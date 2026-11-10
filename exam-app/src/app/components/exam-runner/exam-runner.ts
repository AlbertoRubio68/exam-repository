import { DOCUMENT } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { switchMap } from 'rxjs';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ExamConfig, ExamQuestion } from '../../models/exam.model';
import {
  ExamBackendService,
  ServerExamResult,
  StartExamResponse,
} from '../../services/exam-backend.service';
import { ExamCatalogService } from '../../services/exam-catalog.service';
import { ExamContentService } from '../../services/exam-content.service';
import { ExamStateService } from '../../services/exam-state.service';
import {
  PdfDocument,
  PdfNavigationService,
  PdfPageTarget,
  buildPdfPageLink,
  resolvePdfUrl,
} from '../../services/pdf-navigation.service';
import { ExamResults } from '../exam-results/exam-results';
import { PdfViewer } from '../pdf-viewer/pdf-viewer';
import { QuestionPanel } from '../question-panel/question-panel';

/** Columna visible en pantallas pequeñas; en `lg` se muestran las dos a la vez. */
export type SplitPaneView = 'questions' | 'pdf';

const EMPTY_EXAM: ExamConfig = {
  examId: '',
  title: 'Carregant examen…',
  pdfUrl: '',
  studyPdfUrl: '',
  questions: [],
};

/**
 * Pantalla del examen (integración F2 + F3 + F4): cabecera con el temporizador y
 * el layout split-screen 50/50 (preguntas | visor PDF), con pestañas en móvil.
 *
 * Es la ruta raíz (`app.routes.ts`) y la única dueña del estado del examen:
 * respuestas, navegación y temporizador viven en `ExamStateService` (F4.1). El
 * panel izquierdo usa `QuestionPanel` (F2) y, al comprobar, `ExamResults`
 * (F4.2), que muestra la corrección server-side recibida de la API. El panel
 * derecho monta el visor real de PDF.js (F3) y se registra en
 * `PdfNavigationService` para que los saltos de página se resuelvan dentro de
 * la propia página, sin abrir pestañas nuevas.
 *
 * Cada pregunta apunta a la **guía de estudio** (`studyReference`), que es donde
 * se explica su contenido y la respuesta correcta. El visor puede cambiar entre
 * la guía y el cuadernillo del cuestionario; la página del cuadernillo
 * (`pdfReference`) solo se usa para consultar el enunciado original.
 */
@Component({
  selector: 'app-exam-runner',
  imports: [ExamResults, PdfViewer, QuestionPanel],
  templateUrl: './exam-runner.html',
  styleUrl: './exam-runner.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamRunner implements AfterViewInit, OnDestroy {
  private readonly pdfNavigation = inject(PdfNavigationService);
  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly router = inject(Router, { optional: true });
  private readonly backend = inject(ExamBackendService, { optional: true });
  private readonly catalog = inject(ExamCatalogService, { optional: true });
  private readonly content = inject(ExamContentService, { optional: true });

  /** Estado del examen en curso (respuestas, navegación, temporizador). */
  readonly state = inject(ExamStateService);

  /** Configuración del examen cargada desde el catálogo. */
  readonly exam = signal<ExamConfig>({
    examId: '',
    title: '',
    pdfUrl: '',
    studyPdfUrl: '',
    questions: [],
  });

  /** Estado de la carga server-side del intento. */
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly submitting = signal(false);
  readonly serverResult = signal<ServerExamResult | null>(null);

  private attemptId: string | null = null;

  /**
   * URLs absolutas de los PDF, resueltas contra el `base href` para que
   * funcionen igual en local y bajo el subdirectorio de GitHub Pages.
   */
  readonly studyPdfUrl = computed(() => resolvePdfUrl(this.exam().studyPdfUrl));
  readonly questionnairePdfUrl = computed(() => resolvePdfUrl(this.exam().pdfUrl));

  /** `true` cuando se ha pulsado "Comprovar resultats". */
  readonly checked = signal(false);

  /** Columna visible en móvil / tablet. */
  readonly view = signal<SplitPaneView>('questions');

  /** Documento que muestra el visor: la guía de estudio por defecto. */
  readonly activeDocument = signal<PdfDocument>('study');

  /** Página que el visor debe mostrar (1-based). */
  readonly targetPage = signal(1);

  /** Contador de peticiones de salto, para repetir saltos a la misma página. */
  readonly pageRequest = signal(0);

  /** URL del documento activo del visor. */
  readonly activePdfUrl = computed(() =>
    this.activeDocument() === 'study' ? this.studyPdfUrl() : this.questionnairePdfUrl(),
  );

  /** Pregunta visible, o `null` si el examen está vacío. */
  readonly current = this.state.currentQuestion;

  /** Número total de preguntas. */
  readonly total = this.state.totalQuestions;

  /** Contador de respuestas en singular o plural. */
  readonly answeredLabel = computed(() => {
    const answered = this.state.answeredCount();
    return answered === 1 ? '1 resposta' : `${answered} respostes`;
  });

  /** El botón de comprobación requiere al menos una respuesta. */
  readonly canCheck = computed(() => this.state.answeredCount() > 0);

  @ViewChild('pdfViewer') private pdfViewer?: PdfViewer;

  private unregisterViewer: (() => void) | null = null;

  constructor() {
    const examId = this.route?.snapshot.paramMap.get('examId');
    if (!examId || !this.backend) {
      this.loading.set(false);
      return;
    }

    void this.startExam(examId);
  }

  private async startExam(examId: string): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const response = await this.backend?.startExam(examId);
      if (!response || !this.backend) {
        throw new Error('El backend de exámenes no está disponible.');
      }
      const [studyPdf, questionnairePdf] = await Promise.all([
        this.backend.getPdfUrl(response.attemptId, 'study'),
        this.backend.getPdfUrl(response.attemptId, 'questionnaire'),
      ]);
      this.attemptId = response.attemptId;
      this.setExam(
        toClientExam(response, studyPdf.url, questionnairePdf.url),
        response.durationMinutes ?? 90,
      );
    } catch (error) {
      this.loadError.set(describeBackendError(error));
      this.attemptId = null;
      await this.router?.navigateByUrl('/');
    } finally {
      this.loading.set(false);
    }
  }

  /** Instala una configuración y reinicia el estado para el nuevo examen. */
  private setExam(exam: ExamConfig, durationMinutes = 90): void {
    this.exam.set(exam);
    this.state.loadExam(exam, { durationSeconds: durationMinutes * 60, autoStart: true });
    this.checked.set(false);
    this.serverResult.set(null);
  }

  /**
   * Conecta el visor real (F3) con el bus de navegación (F4.2). El registro se
   * libera en `ngOnDestroy` para no dejar referencias al componente destruido.
   */
  ngAfterViewInit(): void {
    this.unregisterViewer = this.pdfNavigation.registerViewer((target) =>
      this.applyNavigation(target),
    );
  }

  ngOnDestroy(): void {
    this.unregisterViewer?.();
    this.unregisterViewer = null;
  }

  protected backToCatalog(): void {
    void this.router?.navigateByUrl('/');
  }

  protected showQuestions(): void {
    this.view.set('questions');
  }

  protected showPdf(): void {
    this.view.set('pdf');
  }

  /** Cambia el documento del visor manteniendo el contexto de la pregunta visible. */
  protected showDocument(document: PdfDocument): void {
    if (document === this.activeDocument()) {
      return;
    }
    const question = this.current();
    const page =
      document === 'study'
        ? (question?.studyReference.page ?? 1)
        : (question?.pdfReference.page ?? 1);
    this.activeDocument.set(document);
    this.targetPage.set(page);
    this.pageRequest.update((request) => request + 1);
    this.view.set('pdf');
  }

  /** Guarda la opción marcada por el usuario en el estado del examen. */
  protected selectAnswer(event: { questionId: number; optionIndex: number }): void {
    if (!this.state.selectAnswer(event.questionId, event.optionIndex)) {
      return;
    }
    const attemptId = this.attemptId;
    if (attemptId && this.backend) {
      void this.backend
        .saveAnswer(attemptId, event.questionId, event.optionIndex)
        .catch((error: unknown) => this.loadError.set(describeBackendError(error)));
    }
  }

  /** Navega a un índice concreto (el servicio acota el rango). */
  protected goToIndex(index: number): void {
    this.state.goToIndex(index);
  }

  /** Pausa o reanuda la cuenta atrás. */
  protected toggleTimer(): void {
    if (this.state.isTimerRunning()) {
      this.state.pauseTimer();
    } else {
      this.state.startTimer();
    }
  }

  /** Entrega el examen y muestra el panel de revisión. */
  protected async check(): Promise<void> {
    const attemptId = this.attemptId;
    if (!this.canCheck() || this.checked() || this.submitting() || !attemptId || !this.backend) {
      return;
    }
    this.submitting.set(true);
    this.loadError.set(null);
    try {
      const result = await this.backend.submitExam(attemptId, this.state.answers());
      this.serverResult.set(result);
      this.state.finish();
      this.checked.set(true);
    } catch (error) {
      this.loadError.set(describeBackendError(error));
    } finally {
      this.submitting.set(false);
    }
  }

  /** Reinicia el examen conservando el cuestionario. */
  protected async retry(): Promise<void> {
    const examId = this.exam().examId;
    if (examId && this.backend) {
      await this.startExam(examId);
    }
    this.view.set('questions');
  }

  /**
   * Salta a la página de la guía de estudio de la pregunta visible.
   *
   * Con el visor conectado el salto es interno; sin visor se abre la guía en una
   * pestaña nueva en la página indicada.
   */
  protected openStudyReference(question: ExamQuestion | null = this.current()): void {
    if (!question) {
      return;
    }
    this.pdfNavigation.goToStudyPage(question.studyReference.page);
    if (!this.pdfNavigation.hasViewer) {
      this.document.defaultView?.open(
        buildPdfPageLink(this.studyPdfUrl(), question.studyReference.page),
        '_blank',
        'noopener',
      );
    }
  }

  /**
   * Consulta la página del cuadernillo del cuestionario (referencia histórica).
   *
   * No es el botón de la guía: solo permite ver el enunciado original.
   */
  protected openQuestionnaireReference(question: ExamQuestion | null = this.current()): void {
    if (!question) {
      return;
    }
    this.pdfNavigation.goToQuestionnairePage(question.pdfReference.page);
    if (!this.pdfNavigation.hasViewer) {
      this.document.defaultView?.open(
        buildPdfPageLink(this.questionnairePdfUrl(), question.pdfReference.page),
        '_blank',
        'noopener',
      );
    }
  }

  /** Salta a una página concreta de la guía de estudio (petición del panel de preguntas). */
  protected openStudyReferencePage(page: number): void {
    this.pdfNavigation.goToStudyPage(page);
    if (!this.pdfNavigation.hasViewer) {
      this.document.defaultView?.open(
        buildPdfPageLink(this.studyPdfUrl(), page),
        '_blank',
        'noopener',
      );
    }
  }

  /**
   * Aplica un destino de navegación: cambia de documento si hace falta y salta de página.
   *
   * Si el documento no cambia se llama directamente a `goToPage()` del visor (salto
   * inmediato, sin esperar a la detección de cambios). Si cambia, basta con actualizar
   * los inputs: el visor recarga el PDF y aplica `initialPage` al terminar la carga.
   */
  private applyNavigation(target: PdfPageTarget): void {
    const switching = target.document !== this.activeDocument();
    this.activeDocument.set(target.document);
    this.targetPage.set(target.page);
    this.pageRequest.update((request) => request + 1);
    this.view.set('pdf');
    if (!switching) {
      void this.pdfViewer?.goToPage(target.page);
    }
  }
}

function toClientExam(
  response: StartExamResponse,
  studyPdfUrl: string,
  questionnairePdfUrl: string,
): ExamConfig {
  return {
    ...response.exam,
    studyPdfUrl,
    pdfUrl: questionnairePdfUrl,
    questions: response.exam.questions.map((question) => ({
      ...question,
      id: Number(question.id),
      explanation: '',
      // start-exam never sends the answer key. The placeholder is only for the
      // existing navigation model and is never used for client-side scoring.
      correctAnswer: null,
    })),
  };
}

function describeBackendError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'No se ha podido cargar el examen.';
}
