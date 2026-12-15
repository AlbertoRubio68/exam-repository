import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { ExamQuestion } from '../../models/exam.model';
import { ExamResult, QuestionOutcome, QuestionResult } from '../../services/exam-scoring';
import {
  PdfNavigationService,
  PdfPageTarget,
  buildPdfPageLink,
} from '../../services/pdf-navigation.service';
import { optionLetter } from '../../utils/option-letter';

/** Filtros disponibles en la lista de revisión. */
type ResultFilter = QuestionOutcome | 'all';

/** Opción del selector de filtros. */
interface FilterOption {
  value: ResultFilter;
  label: string;
  count: number;
}

/** Número formateado en catalán (coma decimal) con dos decimales. */
function formatNumber(value: number): string {
  return new Intl.NumberFormat('ca-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * Panel de revisión del examen (F4.2).
 *
 * Muestra el resumen de la corrección (aciertos, fallos, preguntas en blanco y
 * anuladas) y la lista de preguntas con la respuesta marcada, la correcta y su
 * justificación. Al pulsar una pregunta se solicita el salto a la página del
 * PDF de referencia a través de `PdfNavigationService`; si el visor PDF (F3)
 * todavía no está conectado, se abre el documento en una pestaña nueva en la
 * página indicada.
 */
@Component({
  selector: 'app-exam-results',
  templateUrl: './exam-results.html',
  styleUrl: './exam-results.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamResults {
  /** Preguntas del examen, en orden. */
  readonly questions = input.required<readonly ExamQuestion[]>();

  /** URL del PDF de referencia (para el enlace directo de reserva). */
  readonly pdfUrl = input.required<string>();

  /** URL de la guía de estudio (para el enlace directo de reserva). */
  readonly studyPdfUrl = input.required<string>();

  /** Resultado corregido por el backend; nunca se recalcula con una clave local. */
  readonly serverResult = input.required<ExamResult | null>();

  /** Emite cuando el usuario quiere repetir el examen. */
  readonly retry = output<void>();

  /** Emite el destino (documento + página) cada vez que se pide un salto. */
  readonly referenceJumped = output<PdfPageTarget>();

  private readonly pdfNavigation = inject(PdfNavigationService);
  private readonly document = inject(DOCUMENT);

  /** Corrección completa recibida del backend. */
  readonly result = computed<ExamResult>(() => this.serverResult() ?? emptyResult());

  /** Filtro activo de la lista. */
  readonly filter = signal<ResultFilter>('all');

  /** Filtros con el número de preguntas de cada tipo. */
  readonly filters = computed<FilterOption[]>(() => {
    const result = this.result();
    return [
      { value: 'all', label: 'Totes', count: result.total },
      { value: 'incorrect', label: 'Fallades', count: result.incorrect },
      { value: 'correct', label: 'Correctes', count: result.correct },
      { value: 'blank', label: 'En blanc', count: result.blank },
      { value: 'annulled', label: 'Anul·lades', count: result.annulled },
    ];
  });

  /** Preguntas visibles según el filtro activo. */
  readonly visibleQuestions = computed<QuestionResult[]>(() => {
    const filter = this.filter();
    const questions = this.result().questions;
    return filter === 'all' ? questions : questions.filter((item) => item.outcome === filter);
  });

  /** Nota sobre 10 formateada. */
  readonly scoreLabel = computed(() => formatNumber(this.result().score));

  /** Porcentaje de aciertos formateado. */
  readonly percentageLabel = computed(() => `${formatNumber(this.result().percentage)} %`);

  /** Letra de una opción (A, B, C...). */
  readonly optionLetter = optionLetter;

  /** Texto legible del resultado de una pregunta. */
  outcomeLabel(outcome: QuestionOutcome): string {
    switch (outcome) {
      case 'correct':
        return 'Correcta';
      case 'incorrect':
        return 'Fallada';
      case 'blank':
        return 'En blanc';
      case 'annulled':
        return 'Anul·lada';
    }
  }

  /** Clases Tailwind de la etiqueta de resultado. */
  outcomeClasses(outcome: QuestionOutcome): string {
    switch (outcome) {
      case 'correct':
        return 'bg-emerald-100 text-emerald-800';
      case 'incorrect':
        return 'bg-rose-100 text-rose-800';
      case 'blank':
        return 'bg-amber-100 text-amber-800';
      case 'annulled':
        return 'bg-slate-200 text-slate-700';
    }
  }

  /** Texto de la opción marcada por el usuario, o `null` si no contestó. */
  selectedText(item: QuestionResult): string | null {
    if (item.selectedAnswer === null) {
      return null;
    }
    return `${optionLetter(item.selectedAnswer)}) ${item.options[item.selectedAnswer]}`;
  }

  /** Texto de la opción correcta, o `null` si la pregunta está anulada. */
  correctText(item: QuestionResult): string | null {
    if (item.correctAnswer === null) {
      return null;
    }
    return `${optionLetter(item.correctAnswer)}) ${item.options[item.correctAnswer]}`;
  }

  /** Enlace directo a la página de la guía de estudio de la pregunta. */
  studyLink(item: QuestionResult): string {
    if (item.studyReference.status === 'unmapped') {
      return '#';
    }
    return buildPdfPageLink(this.studyPdfUrl(), item.studyReference.page);
  }

  /** Enlace directo al cuadernillo del cuestionario (dato histórico). */
  questionnaireLink(item: QuestionResult): string {
    return buildPdfPageLink(this.pdfUrl(), item.pdfReference.page);
  }

  /**
   * Salta a la página de la guía de estudio donde se explica la pregunta.
   *
   * Con el visor conectado el salto es interno; sin visor se abre la guía en una
   * pestaña nueva. En ambos casos se cancela la navegación del enlace cuando procede
   * para no duplicar la acción.
   */
  openStudyReference(item: QuestionResult, event?: Event): void {
    event?.preventDefault();
    if (item.studyReference.status === 'unmapped') {
      return;
    }
    this.referenceJumped.emit({ document: 'study', page: item.studyReference.page });
    this.pdfNavigation.goToStudyPage(item.studyReference.page);
    if (!this.pdfNavigation.hasViewer) {
      this.document.defaultView?.open(this.studyLink(item), '_blank', 'noopener');
    }
  }

  /**
   * Salta a la página del cuadernillo del cuestionario (referencia histórica).
   *
   * No se usa para el botón de la guía: solo permite consultar el enunciado original.
   */
  openQuestionnaireReference(item: QuestionResult, event?: Event): void {
    event?.preventDefault();
    this.referenceJumped.emit({ document: 'questionnaire', page: item.pdfReference.page });
    this.pdfNavigation.goToQuestionnairePage(item.pdfReference.page);
    if (!this.pdfNavigation.hasViewer) {
      this.document.defaultView?.open(this.questionnaireLink(item), '_blank', 'noopener');
    }
  }
}

function emptyResult(): ExamResult {
  return {
    total: 0,
    computable: 0,
    correct: 0,
    incorrect: 0,
    blank: 0,
    annulled: 0,
    answered: 0,
    percentage: 0,
    score: 0,
    questions: [],
    failedQuestions: [],
    blankQuestions: [],
  };
}
