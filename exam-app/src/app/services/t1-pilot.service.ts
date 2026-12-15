import { inject, Injectable } from '@angular/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AUTH_CLIENT } from './auth-client';
import { AuthService } from './auth.service';
import type {
  T1AttemptProjection,
  T1AttemptQuestion,
  T1Availability,
  T1CheckResult,
  T1FirstCheck,
  T1Guide,
  T1PilotErrorCode,
  T1PilotMode,
  T1PilotSize,
  T1QuestionProjection,
  T1QuestionView,
  T1SaveResult,
  T1SubmitResult,
  T1Summary,
  T1UnavailableProjection,
} from '../models/t1-pilot.model';

const ERROR_CODES = new Set<T1PilotErrorCode>([
  'PILOT_ACCESS_REQUIRED',
  'ATTEMPT_NOT_FOUND',
  'QUESTION_NOT_FOUND',
  'INVALID_INPUT',
  'INVALID_SIZE',
  'UNKNOWN_ACTION',
  'ANSWER_REQUIRED',
  'ANSWER_LOCKED',
  'PRESENTATION_MISMATCH',
  'REVISION_CONFLICT',
  'ATTEMPT_UNAVAILABLE',
  'GUIDE_UNAVAILABLE',
  'CONSENT_REQUIRED',
  'INSUFFICIENT_QUESTIONS',
  'AVAILABILITY_CHANGED',
  'IDEMPOTENCY_CONFLICT',
  'INTERNAL_ERROR',
  'UNAUTHENTICATED',
]);

export class T1PilotServiceError extends Error {
  constructor(
    message: string,
    readonly code: T1PilotErrorCode,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'T1PilotServiceError';
  }
}

export interface T1StartRequest {
  size: T1PilotSize;
  availabilityRevision: string;
  allowSeen: boolean;
  idempotencyKey: string;
}

export interface T1SaveRequest {
  attemptId: string;
  ordinal: number;
  selectedOption: number | null;
  revision: number;
  idempotencyKey: string;
}

export interface T1CheckRequest {
  attemptId: string;
  ordinal: number;
  selectedOption: number | null;
  revision: number;
}

/** UUID nuevo para cada operación idempotente; no se reutiliza entre peticiones. */
export function newT1IdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Cliente del piloto privado T1-100.
 *
 * Solo envía los campos del contrato revisado y proyecta las respuestas a los
 * DTO públicos permitidos. La corrección, la selección y la autorización viven
 * exclusivamente en el servidor.
 */
@Injectable({ providedIn: 'root' })
export class T1PilotService {
  private readonly client = inject<SupabaseClient>(AUTH_CLIENT);
  private readonly auth = inject(AuthService);

  async availability(mode: T1PilotMode, size: T1PilotSize): Promise<T1Availability> {
    const data = await this.invoke({ action: 'availability', mode, size });
    return readAvailability(data);
  }

  start(mode: T1PilotMode, request: T1StartRequest): Promise<T1AttemptProjection> {
    return this.invoke({
      action: mode === 'exam' ? 'start_exam' : 'start_study',
      size: request.size,
      availabilityRevision: request.availabilityRevision,
      allowSeen: request.allowSeen,
      idempotencyKey: request.idempotencyKey,
    }).then((data) => readAttempt(data));
  }

  async view(
    attemptId: string,
    ordinal: number,
    presentationId: string,
  ): Promise<T1QuestionView> {
    const data = await this.invoke({ action: 'view', attemptId, ordinal, presentationId });
    if (isUnavailable(data)) throw attemptUnavailable();
    return readQuestionView(data);
  }

  async save(request: T1SaveRequest): Promise<T1SaveResult> {
    const data = await this.invoke({ action: 'save', ...request });
    if (isUnavailable(data)) throw attemptUnavailable();
    return readRevision(data, false);
  }

  async check(request: T1CheckRequest): Promise<T1CheckResult> {
    const data = await this.invoke({ action: 'check', ...request });
    if (isUnavailable(data)) throw attemptUnavailable();
    const revision = readNumber(data, 'revision');
    const correct = readBoolean(data, 'correct');
    return { revision, correct };
  }

  async restore(attemptId: string): Promise<T1AttemptProjection | T1UnavailableProjection> {
    const data = await this.invoke({ action: 'restore', attemptId });
    if (isUnavailable(data)) return { processed: true, detailAvailable: false };
    return readAttempt(data);
  }

  async submit(attemptId: string): Promise<T1SubmitResult> {
    const data = await this.invoke({ action: 'submit', attemptId });
    if (isUnavailable(data)) return { processed: true, detailAvailable: false };
    return readSummary(data);
  }

  async latest(mode: T1PilotMode): Promise<T1Summary | null> {
    const data = await this.invoke({ action: 'latest', mode });
    if (data === null) return null;
    return readSummary(data);
  }

  async guide(attemptId: string): Promise<T1Guide> {
    const data = await this.invoke({ action: 'guide', attemptId });
    if (isUnavailable(data)) throw attemptUnavailable();
    if (!isRecord(data)) invalidResponse();
    return {
      url: readString(data, 'url'),
      expiresAt: readString(data, 'expiresAt'),
    };
  }

  private async invoke(body: Record<string, unknown>): Promise<unknown> {
    await this.requireAuthenticatedSession();

    let response: { data: unknown; error: unknown };
    try {
      response = await this.client.functions.invoke<unknown>('t1-pilot', { body });
    } catch (error) {
      throw await this.normalizeError(error);
    }

    if (response.error) {
      throw await this.normalizeError(response.error);
    }

    const envelope = response.data;
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || !('data' in envelope)) {
      throw new T1PilotServiceError(
        'La resposta del pilot no és vàlida.',
        'INVALID_RESPONSE',
      );
    }
    return (envelope as { data: unknown }).data;
  }

  private async requireAuthenticatedSession(): Promise<void> {
    try {
      await this.auth.whenReady();
    } catch (error) {
      throw new T1PilotServiceError(
        'No s’ha pogut comprovar la sessió activa.',
        'AUTHENTICATION_ERROR',
        undefined,
        { cause: error },
      );
    }

    if (!this.auth.session()) {
      throw new T1PilotServiceError(
        'Cal iniciar sessió per accedir al pilot privat.',
        'UNAUTHENTICATED',
        401,
      );
    }
  }

  private async normalizeError(error: unknown): Promise<T1PilotServiceError> {
    if (error instanceof T1PilotServiceError) return error;

    const details =
      error && typeof error === 'object'
        ? (error as {
            message?: unknown;
            status?: unknown;
            context?: { status?: unknown; json?: unknown; clone?: unknown; body?: unknown };
          })
        : {};
    const context = details.context;
    const status =
      typeof details.status === 'number'
        ? details.status
        : typeof context?.status === 'number'
          ? context.status
          : undefined;

    let code: T1PilotErrorCode | undefined;
    let serverMessage: string | undefined;
    if (context && typeof context === 'object') {
      try {
        let body: unknown = context.body;
        if (typeof context.json === 'function') {
          const source =
            typeof context.clone === 'function'
              ? (context.clone as () => { json: () => Promise<unknown> })()
              : (context as unknown as { json: () => Promise<unknown> });
          body = await source.json();
        }
        if (body && typeof body === 'object' && 'error' in body) {
          const raw = (body as { error: unknown }).error;
          if (typeof raw === 'string' && ERROR_CODES.has(raw as T1PilotErrorCode)) {
            code = raw as T1PilotErrorCode;
          } else if (raw && typeof raw === 'object') {
            const candidate = raw as { code?: unknown; message?: unknown };
            if (typeof candidate.code === 'string' && ERROR_CODES.has(candidate.code as T1PilotErrorCode)) {
              code = candidate.code as T1PilotErrorCode;
            }
            if (typeof candidate.message === 'string' && candidate.message.trim()) {
              serverMessage = candidate.message;
            }
          }
        }
      } catch {
        // El cuerpo del error no es JSON o ya se consumió: se normaliza igualmente.
      }
    }

    const transportMessage =
      typeof details.message === 'string' && details.message.trim() ? details.message : undefined;
    const message = serverMessage ?? transportMessage ?? 'No s’ha pogut completar l’operació del pilot.';
    return new T1PilotServiceError(message, code ?? 'FUNCTION_ERROR', status, { cause: error });
  }
}

function invalidResponse(): never {
  throw new T1PilotServiceError('La resposta del pilot no és vàlida.', 'INVALID_RESPONSE');
}

function attemptUnavailable(): T1PilotServiceError {
  return new T1PilotServiceError(
    'Aquest intent ja no està disponible.',
    'ATTEMPT_UNAVAILABLE',
    409,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readNumber(source: unknown, key: string): number {
  if (!isRecord(source)) invalidResponse();
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) invalidResponse();
  return value;
}

function readBoolean(source: unknown, key: string): boolean {
  if (!isRecord(source)) invalidResponse();
  const value = source[key];
  if (typeof value !== 'boolean') invalidResponse();
  return value;
}

function readString(source: unknown, key: string): string {
  if (!isRecord(source)) invalidResponse();
  const value = source[key];
  if (typeof value !== 'string' || value === '') invalidResponse();
  return value;
}

function readOptions(source: unknown): string[] {
  if (!isRecord(source) || !Array.isArray(source['options'])) invalidResponse();
  const options = source['options'];
  if (options.length !== 4 || !options.every((option) => typeof option === 'string')) {
    invalidResponse();
  }
  return options as string[];
}

function readAvailability(data: unknown): T1Availability {
  if (!isRecord(data) || !Array.isArray(data['possibleSizes'])) invalidResponse();
  const possibleSizes = data['possibleSizes'];
  if (!possibleSizes.every((size) => typeof size === 'number')) invalidResponse();
  return {
    total: readNumber(data, 'total'),
    unseen: readNumber(data, 'unseen'),
    possibleSizes: [...(possibleSizes as T1PilotSize[])],
    needsConsent: readBoolean(data, 'needsConsent'),
    availabilityRevision: readString(data, 'availabilityRevision'),
  };
}

function readFirstCheck(data: unknown): T1FirstCheck | null {
  if (data === null || data === undefined) return null;
  if (!isRecord(data)) invalidResponse();
  return {
    correct: readBoolean(data, 'correct'),
    selectedOption: readNumber(data, 'selectedOption'),
    revision: readNumber(data, 'revision'),
  };
}

function readOptionalSolutionFields(data: Record<string, unknown>): Partial<T1QuestionProjection> {
  const fields: Partial<T1QuestionProjection> = {};
  if ('correctOption' in data) {
    const value = data['correctOption'];
    if (
      value !== null &&
      (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 3)
    ) {
      invalidResponse();
    }
    fields.correctOption = value as number | null;
  }
  if ('explanation' in data) {
    const value = data['explanation'];
    if (value !== null && typeof value !== 'string') invalidResponse();
    fields.explanation = value as string | null;
  }
  if ('reference' in data) {
    const value = data['reference'];
    if (value !== null && typeof value !== 'string') invalidResponse();
    fields.reference = value as string | null;
  }
  return fields;
}

function readQuestion(data: unknown): T1QuestionProjection {
  if (!isRecord(data)) invalidResponse();
  const ordinal = readNumber(data, 'ordinal');
  if (!Number.isInteger(ordinal) || ordinal < 1) invalidResponse();
  return {
    ordinal,
    prompt: readString(data, 'prompt'),
    options: readOptions(data),
    ...readOptionalSolutionFields(data),
  };
}

function readSelectedOption(data: unknown): number | null {
  if (!isRecord(data)) invalidResponse();
  const selectedRaw = data['selectedOption'];
  if (selectedRaw === null || selectedRaw === undefined) return null;
  if (
    typeof selectedRaw !== 'number' ||
    !Number.isInteger(selectedRaw) ||
    selectedRaw < 0 ||
    selectedRaw > 3
  ) {
    return invalidResponse();
  }
  return selectedRaw;
}

function readAttemptQuestion(data: unknown): T1AttemptQuestion {
  if (!isRecord(data)) invalidResponse();
  return {
    ...readQuestion(data),
    selectedOption: readSelectedOption(data),
    firstCheck: readFirstCheck(data['firstCheck']),
  };
}

function readQuestionView(data: unknown): T1QuestionView {
  if (!isRecord(data)) invalidResponse();
  return {
    ...readQuestion(data),
    selectedOption: readSelectedOption(data),
    firstCheck: readFirstCheck(data['firstCheck']),
  };
}

function readAttempt(data: unknown): T1AttemptProjection {
  if (!isRecord(data) || !Array.isArray(data['questions'])) invalidResponse();
  const mode = data['mode'];
  if (mode !== 'exam' && mode !== 'study') invalidResponse();
  const status = data['status'];
  if (status !== 'in_progress' && status !== 'submitted') invalidResponse();
  const deadline = data['deadline'];
  if (deadline !== null) invalidResponse();
  const questions = data['questions'].map((question) => readAttemptQuestion(question));
  const size = readNumber(data, 'size');
  if (!Number.isInteger(size) || size <= 0) invalidResponse();
  if (questions.length !== size) invalidResponse();
  return {
    attemptId: readString(data, 'attemptId'),
    presentationId: readString(data, 'presentationId'),
    mode,
    deadline: null,
    size,
    status,
    revision: readNumber(data, 'revision'),
    questions,
  };
}

function readRevision(data: unknown, requireCorrect: boolean): T1SaveResult {
  if (!isRecord(data)) invalidResponse();
  const revision = readNumber(data, 'revision');
  if (requireCorrect) readBoolean(data, 'correct');
  return { revision };
}

function isUnavailable(data: unknown): data is T1UnavailableProjection {
  return isRecord(data) && data['processed'] === true && data['detailAvailable'] === false;
}

function readSummary(data: unknown): T1Summary {
  if (!isRecord(data)) invalidResponse();
  const completedAt = data['completedAt'];
  if (typeof completedAt !== 'string' || completedAt === '') invalidResponse();
  const scoreRaw = data['score'];
  if (scoreRaw !== null && (typeof scoreRaw !== 'number' || !Number.isFinite(scoreRaw))) {
    invalidResponse();
  }
  return {
    attemptId: readString(data, 'attemptId'),
    completedAt,
    correct: readNumber(data, 'correct'),
    incorrect: readNumber(data, 'incorrect'),
    blank: readNumber(data, 'blank'),
    checked: readNumber(data, 'checked'),
    gradedAtClose: readNumber(data, 'gradedAtClose'),
    score: scoreRaw === null ? null : (scoreRaw as number),
  };
}
