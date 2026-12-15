import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { RouterLink } from '@angular/router';
import {
  T1_PILOT_SIZES,
  isT1PilotSize,
  type T1AttemptProjection,
  type T1AttemptQuestion,
  type T1Availability,
  type T1FirstCheck,
  type T1PilotErrorCode,
  type T1PilotMode,
  type T1PilotSize,
  type T1QuestionView,
  type T1Summary,
  type T1UnavailableProjection,
} from '../../models/t1-pilot.model';
import { AuthService } from '../../services/auth.service';
import {
  T1PilotService,
  T1PilotServiceError,
  newT1IdempotencyKey,
} from '../../services/t1-pilot.service';

const ACTIVE_ATTEMPT_KEY = 't1-pilot-active-attempt';

/**
 * Pantalla mínima del piloto privat T1-100 sense cronòmetre.
 *
 * Només consumeix el contracte `POST /functions/v1/t1-pilot`; la selecció,
 * la correcció i la conservació dels resultats es resolen al servidor.
 */
@Component({
  selector: 'app-t1-pilot',
  imports: [
    DatePipe,
    MatButtonModule,
    MatCardModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatRadioModule,
    RouterLink,
  ],
  templateUrl: './t1-pilot.html',
  styleUrl: './t1-pilot.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class T1PilotComponent {
  private readonly auth = inject(AuthService);
  private readonly pilot = inject(T1PilotService);

  private availabilityRequest = 0;

  readonly authenticated = computed(() => Boolean(this.auth.session()));
  readonly approvedSizes = T1_PILOT_SIZES;

  readonly initializing = signal(true);
  readonly accessDenied = signal(false);
  readonly availability = signal<T1Availability | null>(null);
  readonly availabilityLoading = signal(false);
  readonly mode = signal<T1PilotMode>('exam');
  readonly size = signal<T1PilotSize>(10);
  readonly consentConfirmed = signal(false);
  readonly starting = signal(false);

  readonly attempt = signal<T1AttemptProjection | null>(null);
  readonly currentOrdinal = signal(1);
  readonly currentQuestion = signal<T1QuestionView | null>(null);
  readonly viewLoading = signal(false);
  readonly selection = signal<number | null>(null);
  readonly saving = signal(false);
  readonly checking = signal(false);
  readonly submitting = signal(false);

  readonly summary = signal<T1Summary | null>(null);
  readonly summaryMode = signal<T1PilotMode | null>(null);
  readonly summaryReview = signal<T1AttemptProjection | null>(null);
  readonly summaryReviewLoading = signal(false);
  readonly summaryReviewError = signal<string | null>(null);
  readonly guideUrl = signal<string | null>(null);
  readonly guideLoading = signal(false);

  readonly latestExam = signal<T1Summary | null>(null);
  readonly latestStudy = signal<T1Summary | null>(null);
  readonly historyLoading = signal(false);
  readonly historyError = signal<string | null>(null);

  readonly errorMessage = signal<string | null>(null);
  readonly noticeMessage = signal<string | null>(null);

  readonly visibleSizes = computed<readonly T1PilotSize[]>(() => {
    const serverSizes = this.availability()?.possibleSizes ?? [];
    return T1_PILOT_SIZES.filter((candidate) => serverSizes.includes(candidate));
  });

  readonly needsConsent = computed(() => this.availability()?.needsConsent === true);

  readonly canStart = computed(
    () =>
      this.authenticated() &&
      !this.initializing() &&
      !this.availabilityLoading() &&
      !this.starting() &&
      this.availability() !== null &&
      this.visibleSizes().includes(this.size()) &&
      (!this.needsConsent() || this.consentConfirmed()),
  );

  readonly currentAnswerLocked = computed(() => this.currentQuestion()?.firstCheck != null);

  readonly hasUnsavedSelection = computed(() => {
    const question = this.currentQuestion();
    const selected = this.selection();
    return (
      question !== null &&
      !this.currentAnswerLocked() &&
      selected !== null &&
      selected !== question.selectedOption
    );
  });

  readonly busy = computed(
    () =>
      this.availabilityLoading() ||
      this.starting() ||
      this.viewLoading() ||
      this.saving() ||
      this.checking() ||
      this.submitting(),
  );

  constructor() {
    void this.initialize();
  }

  selectMode(value: unknown): void {
    if (value !== 'exam' && value !== 'study') return;
    if (this.mode() === value || this.attempt() || this.busy()) return;
    this.mode.set(value);
    this.consentConfirmed.set(false);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    void this.refreshAvailability();
  }

  selectSize(value: unknown): void {
    if (!isT1PilotSize(value)) return;
    if (!this.visibleSizes().includes(value) || this.size() === value || this.attempt() || this.busy()) {
      return;
    }
    this.size.set(value);
    this.consentConfirmed.set(false);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    void this.refreshAvailability();
  }

  async startAttempt(): Promise<void> {
    if (!this.canStart()) return;
    const availability = this.availability();
    if (!availability) return;

    this.starting.set(true);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    try {
      const projection = await this.pilot.start(this.mode(), {
        size: this.size(),
        availabilityRevision: availability.availabilityRevision,
        allowSeen: this.needsConsent() && this.consentConfirmed(),
        idempotencyKey: newT1IdempotencyKey(),
      });
      this.enterAttempt(projection);
      this.storeAttemptId(projection.attemptId);
      await this.openQuestion(1);
    } catch (error) {
      await this.handleStartError(error);
    } finally {
      this.starting.set(false);
    }
  }

  goToQuestion(ordinal: number): void {
    if (!this.attempt() || this.busy()) return;
    if (this.hasUnsavedSelection()) {
      this.errorMessage.set(null);
      this.noticeMessage.set(
        'Hi ha una selecció sense desar. Prem «Guardar resposta» abans de canviar de pregunta.',
      );
      return;
    }
    void this.openQuestion(ordinal);
  }

  selectOption(value: unknown): void {
    if (this.currentAnswerLocked() || this.busy()) return;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 3) return;
    this.selection.set(value);
    this.noticeMessage.set(null);
  }

  async saveAnswer(): Promise<void> {
    const attempt = this.attempt();
    const question = this.currentQuestion();
    const selectedOption = this.selection();
    if (
      !attempt ||
      !question ||
      selectedOption === null ||
      this.currentAnswerLocked() ||
      this.busy()
    ) {
      return;
    }

    this.saving.set(true);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    try {
      const result = await this.pilot.save({
        attemptId: attempt.attemptId,
        ordinal: question.ordinal,
        selectedOption,
        revision: attempt.revision,
        idempotencyKey: newT1IdempotencyKey(),
      });
      this.updateRevision(result.revision);
      this.updateQuestion(question.ordinal, { selectedOption });
      this.noticeMessage.set('Resposta desada.');
    } catch (error) {
      await this.handleAttemptError(error);
    } finally {
      this.saving.set(false);
    }
  }

  async checkAnswer(): Promise<void> {
    const attempt = this.attempt();
    const question = this.currentQuestion();
    const selectedOption = this.selection();
    if (
      !attempt ||
      attempt.mode !== 'study' ||
      !question ||
      selectedOption === null ||
      this.currentAnswerLocked() ||
      this.busy()
    ) {
      return;
    }

    this.checking.set(true);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    try {
      const result = await this.pilot.check({
        attemptId: attempt.attemptId,
        ordinal: question.ordinal,
        selectedOption,
        revision: attempt.revision,
      });
      const firstCheck: T1FirstCheck = {
        correct: result.correct,
        selectedOption,
        revision: result.revision,
      };
      this.updateRevision(result.revision);
      this.updateQuestion(question.ordinal, { selectedOption, firstCheck });
      await this.refreshRevealedQuestion(attempt, question, selectedOption, firstCheck);
      if (!this.guideUrl()) {
        void this.requestGuide(attempt.attemptId);
      }
    } catch (error) {
      await this.handleAttemptError(error);
    } finally {
      this.checking.set(false);
    }
  }

  async submitAttempt(): Promise<void> {
    const attempt = this.attempt();
    if (!attempt || this.busy()) return;
    if (this.hasUnsavedSelection()) {
      this.errorMessage.set(null);
      this.noticeMessage.set(
        'Hi ha una selecció sense desar. Prem «Guardar resposta» abans de tancar l’intent.',
      );
      return;
    }

    this.submitting.set(true);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    try {
      const result = await this.pilot.submit(attempt.attemptId);
      if (this.isUnavailable(result)) {
        this.attempt.set(null);
        this.currentQuestion.set(null);
        this.clearStoredAttempt();
        this.noticeMessage.set('Aquest intent ja no està disponible.');
        await this.loadLatest();
        await this.refreshAvailability();
        return;
      }
      this.summaryMode.set(attempt.mode);
      this.summary.set(result);
      this.attempt.set(null);
      this.currentQuestion.set(null);
      this.clearStoredAttempt();
      this.summaryReview.set(null);
      this.summaryReviewLoading.set(false);
      this.summaryReviewError.set(null);
      this.guideUrl.set(null);
      void this.loadSummaryDetails(result.attemptId);
      await this.loadLatest();
    } catch (error) {
      await this.handleAttemptError(error);
    } finally {
      this.submitting.set(false);
    }
  }

  returnToSetup(): void {
    this.summary.set(null);
    this.summaryMode.set(null);
    this.summaryReview.set(null);
    this.summaryReviewLoading.set(false);
    this.summaryReviewError.set(null);
    this.guideUrl.set(null);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    void this.refreshAvailability();
  }

  async requestGuide(attemptId: string): Promise<void> {
    if (this.guideLoading()) return;
    this.guideLoading.set(true);
    this.errorMessage.set(null);
    try {
      const guide = await this.pilot.guide(attemptId);
      this.guideUrl.set(guide.url);
    } catch (error) {
      this.handleError(error);
    } finally {
      this.guideLoading.set(false);
    }
  }

  correctOptionText(question: T1AttemptQuestion): string | null {
    const option = question.correctOption;
    if (option === null || option === undefined) return null;
    return question.options[option] ?? null;
  }

  formatScore(score: number): string {
    return `${score.toFixed(2).replace('.', ',')} / 10`;
  }

  formatSummaryScore(summary: T1Summary): string {
    return summary.score === null ? 'Sense nota (pràctica)' : this.formatScore(summary.score);
  }

  questionHasAnswer(question: T1AttemptQuestion): boolean {
    return question.selectedOption !== null || question.firstCheck !== null;
  }

  private async initialize(): Promise<void> {
    await this.auth.whenReady();
    if (!this.auth.session()) {
      this.initializing.set(false);
      return;
    }

    await this.refreshAvailability();
    if (this.accessDenied()) {
      this.initializing.set(false);
      return;
    }
    await this.loadLatest();

    const storedAttemptId = this.readStoredAttemptId();
    if (storedAttemptId) {
      try {
        const restored = await this.pilot.restore(storedAttemptId);
        if (this.isUnavailable(restored)) {
          this.clearStoredAttempt();
          this.noticeMessage.set('L’intent anterior ja no està disponible.');
        } else if (restored.status === 'in_progress') {
          this.enterAttempt(restored);
          await this.openQuestion(1);
        } else {
          this.clearStoredAttempt();
        }
      } catch (error) {
        this.clearStoredAttempt();
        this.handleError(error);
      }
    }
    this.initializing.set(false);
  }

  private async refreshAvailability(): Promise<void> {
    if (!this.auth.session()) return;
    const request = ++this.availabilityRequest;
    this.availabilityLoading.set(true);
    try {
      const availability = await this.pilot.availability(this.mode(), this.size());
      if (request !== this.availabilityRequest) return;
      this.availability.set(availability);
      this.consentConfirmed.set(false);
    } catch (error) {
      if (request !== this.availabilityRequest) return;
      this.handleError(error);
    } finally {
      if (request === this.availabilityRequest) {
        this.availabilityLoading.set(false);
      }
    }
  }

  private async loadLatest(): Promise<void> {
    if (!this.auth.session()) return;
    this.historyLoading.set(true);
    this.historyError.set(null);
    try {
      const [exam, study] = await Promise.all([
        this.pilot.latest('exam'),
        this.pilot.latest('study'),
      ]);
      this.latestExam.set(exam);
      this.latestStudy.set(study);
    } catch (error) {
      if (error instanceof T1PilotServiceError && error.code === 'PILOT_ACCESS_REQUIRED') {
        this.accessDenied.set(true);
        return;
      }
      this.historyError.set(this.messageForError(error));
    } finally {
      this.historyLoading.set(false);
    }
  }

  private enterAttempt(attempt: T1AttemptProjection): void {
    this.attempt.set(attempt);
    this.currentOrdinal.set(1);
    const first = attempt.questions[0];
    this.currentQuestion.set(
      first
        ? {
            ordinal: first.ordinal,
            prompt: first.prompt,
            options: first.options,
            ...(first.correctOption !== undefined ? { correctOption: first.correctOption } : {}),
            ...(first.explanation !== undefined ? { explanation: first.explanation } : {}),
            ...(first.reference !== undefined ? { reference: first.reference } : {}),
            selectedOption: first.selectedOption,
            firstCheck: first.firstCheck,
          }
        : null,
    );
    this.selection.set(first?.selectedOption ?? null);
    this.summary.set(null);
    this.summaryReview.set(null);
    this.summaryReviewError.set(null);
    this.guideUrl.set(null);
  }

  private async refreshRevealedQuestion(
    attempt: T1AttemptProjection,
    question: T1QuestionView,
    selectedOption: number,
    firstCheck: T1FirstCheck,
  ): Promise<void> {
    try {
      const revealed = await this.pilot.view(
        attempt.attemptId,
        question.ordinal,
        attempt.presentationId,
      );
      if (this.attempt()?.attemptId !== attempt.attemptId) return;
      const merged: T1QuestionView = { ...question, ...revealed, selectedOption, firstCheck };
      this.currentQuestion.set(merged);
      this.updateQuestion(merged.ordinal, merged);
    } catch {
      // La primera comprovació ja és ferma al servidor; la projecció es recupera en reobrir la pregunta.
    }
  }

  private async loadSummaryDetails(attemptId: string): Promise<void> {
    this.summaryReviewLoading.set(true);
    this.summaryReviewError.set(null);
    try {
      const restored = await this.pilot.restore(attemptId);
      if (this.summary()?.attemptId !== attemptId) return;
      if (this.isUnavailable(restored) || restored.status !== 'submitted') {
        this.summaryReview.set(null);
        this.summaryReviewError.set('No s’ha pogut carregar la revisió de l’intent.');
      } else {
        this.summaryReview.set(restored);
      }
    } catch (error) {
      this.summaryReview.set(null);
      this.summaryReviewError.set(this.messageForError(error));
    } finally {
      this.summaryReviewLoading.set(false);
    }
    try {
      const guide = await this.pilot.guide(attemptId);
      if (this.summary()?.attemptId === attemptId) {
        this.guideUrl.set(guide.url);
      }
    } catch {
      // La guia és un complement del resum; no en bloqueja la visualització.
    }
  }

  private async openQuestion(ordinal: number): Promise<void> {
    const attempt = this.attempt();
    if (!attempt || attempt.status !== 'in_progress') return;
    if (ordinal < 1 || ordinal > attempt.questions.length) return;

    this.currentOrdinal.set(ordinal);
    this.errorMessage.set(null);
    this.noticeMessage.set(null);
    this.viewLoading.set(true);
    try {
      const question = await this.pilot.view(attempt.attemptId, ordinal, attempt.presentationId);
      if (this.attempt()?.attemptId !== attempt.attemptId) return;
      this.currentQuestion.set(question);
      this.selection.set(question.selectedOption);
      this.updateQuestion(question.ordinal, question);
    } catch (error) {
      await this.handleAttemptError(error);
    } finally {
      this.viewLoading.set(false);
    }
  }

  private async restoreCurrentAttempt(): Promise<void> {
    const attempt = this.attempt();
    if (!attempt) return;
    try {
      const restored = await this.pilot.restore(attempt.attemptId);
      if (this.isUnavailable(restored) || restored.status !== 'in_progress') {
        this.attempt.set(null);
        this.currentQuestion.set(null);
        this.selection.set(null);
        this.clearStoredAttempt();
        this.noticeMessage.set('Aquest intent ja no està disponible.');
        await this.loadLatest();
        await this.refreshAvailability();
        return;
      }
      const ordinal = Math.min(Math.max(this.currentOrdinal(), 1), restored.questions.length);
      this.enterAttempt(restored);
      await this.openQuestion(ordinal);
    } catch (error) {
      this.handleError(error);
    }
  }

  private async handleStartError(error: unknown): Promise<void> {
    if (error instanceof T1PilotServiceError) {
      if (
        error.code === 'AVAILABILITY_CHANGED' ||
        error.code === 'CONSENT_REQUIRED' ||
        error.code === 'INSUFFICIENT_QUESTIONS'
      ) {
        this.noticeMessage.set(this.messageForError(error));
        await this.refreshAvailability();
        return;
      }
    }
    this.handleError(error);
  }

  private async handleAttemptError(error: unknown): Promise<void> {
    if (error instanceof T1PilotServiceError) {
      if (
        error.code === 'REVISION_CONFLICT' ||
        error.code === 'ANSWER_LOCKED' ||
        error.code === 'ATTEMPT_UNAVAILABLE' ||
        error.code === 'ATTEMPT_NOT_FOUND'
      ) {
        await this.restoreCurrentAttempt();
        if (this.attempt()) {
          this.noticeMessage.set(this.messageForError(error));
        }
        return;
      }
    }
    this.handleError(error);
  }

  private updateRevision(revision: number): void {
    this.attempt.update((attempt) => (attempt ? { ...attempt, revision } : attempt));
  }

  private updateQuestion(ordinal: number, patch: Partial<T1AttemptQuestion>): void {
    this.attempt.update((attempt) =>
      attempt
        ? {
            ...attempt,
            questions: attempt.questions.map((question) =>
              question.ordinal === ordinal ? { ...question, ...patch } : question,
            ),
          }
        : attempt,
    );
    this.currentQuestion.update((question) =>
      question && question.ordinal === ordinal ? { ...question, ...patch } : question,
    );
  }

  private handleError(error: unknown): void {
    if (error instanceof T1PilotServiceError) {
      if (error.code === 'PILOT_ACCESS_REQUIRED') {
        this.accessDenied.set(true);
        this.errorMessage.set(null);
        return;
      }
      this.errorMessage.set(this.messageForError(error));
      return;
    }
    this.errorMessage.set(
      error instanceof Error && error.message.trim()
        ? error.message
        : 'No s’ha pogut completar l’operació del pilot.',
    );
  }

  private messageForError(error: unknown): string {
    if (error instanceof T1PilotServiceError) {
      return messageForCode(error.code);
    }
    return error instanceof Error && error.message.trim()
      ? error.message
      : 'No s’ha pogut completar l’operació del pilot.';
  }

  private isUnavailable(
    value: T1AttemptProjection | T1UnavailableProjection | T1Summary,
  ): value is T1UnavailableProjection {
    return isUnavailableResponse(value);
  }

  private readStoredAttemptId(): string | null {
    try {
      return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(ACTIVE_ATTEMPT_KEY);
    } catch {
      return null;
    }
  }

  private storeAttemptId(attemptId: string): void {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(ACTIVE_ATTEMPT_KEY, attemptId);
      }
    } catch {
      // Si l’emmagatzematge de sessió no està disponible, l’intent continua en memòria.
    }
  }

  private clearStoredAttempt(): void {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(ACTIVE_ATTEMPT_KEY);
      }
    } catch {
      // Sense emmagatzematge de sessió no hi ha res a netejar.
    }
  }
}

function isUnavailableResponse(value: unknown): value is T1UnavailableProjection {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { processed?: unknown; detailAvailable?: unknown };
  return candidate.processed === true && candidate.detailAvailable === false;
}

function messageForCode(code: T1PilotErrorCode): string {
  switch (code) {
    case 'PILOT_ACCESS_REQUIRED':
      return 'El teu compte no té accés actiu al pilot privat T1-100.';
    case 'UNAUTHENTICATED':
      return 'Cal iniciar sessió per accedir al pilot privat.';
    case 'AUTHENTICATION_ERROR':
      return 'No s’ha pogut comprovar la sessió activa.';
    case 'AVAILABILITY_CHANGED':
      return 'La disponibilitat ha canviat. Revisa la selecció i torna-ho a confirmar.';
    case 'CONSENT_REQUIRED':
      return 'Cal confirmar explícitament la repetició de preguntes ja vistes.';
    case 'INSUFFICIENT_QUESTIONS':
      return 'No hi ha prou preguntes disponibles per a aquesta mida.';
    case 'ANSWER_REQUIRED':
      return 'Selecciona una opció abans de comprovar.';
    case 'ANSWER_LOCKED':
      return 'Aquesta resposta ja està tancada.';
    case 'REVISION_CONFLICT':
      return 'L’estat de l’intent ha canviat. Recarrega’l i torna-ho a provar.';
    case 'PRESENTATION_MISMATCH':
      return 'La presentació de les preguntes no coincideix amb l’intent actiu.';
    case 'ATTEMPT_NOT_FOUND':
    case 'ATTEMPT_UNAVAILABLE':
      return 'Aquest intent ja no està disponible.';
    case 'GUIDE_UNAVAILABLE':
      return 'La guia d’estudi no està disponible mentre l’examen és actiu.';
    case 'QUESTION_NOT_FOUND':
      return 'No s’ha pogut localitzar la pregunta sol·licitada.';
    case 'INVALID_INPUT':
    case 'INVALID_SIZE':
      return 'La sol·licitud no és vàlida per a aquest pilot.';
    case 'IDEMPOTENCY_CONFLICT':
      return 'La sol·licitud coincideix amb una operació diferent. Torna-ho a iniciar.';
    case 'UNKNOWN_ACTION':
      return 'Operació no permesa pel pilot.';
    case 'INVALID_RESPONSE':
      return 'La resposta del servidor no és vàlida.';
    case 'FUNCTION_ERROR':
      return 'No s’ha pogut contactar amb el servidor del pilot.';
    case 'INTERNAL_ERROR':
      return 'El servidor no ha pogut completar l’operació.';
    default:
      return 'No s’ha pogut completar l’operació del pilot.';
  }
}
