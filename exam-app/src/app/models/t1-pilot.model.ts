/** Contrato público del piloto privado T1-100 (Supabase Edge `t1-pilot`). */

export type T1PilotMode = 'exam' | 'study';

/** Tamaños aprobados para el piloto; nunca se habilita 40. */
export const T1_PILOT_SIZES = [10, 20, 30, 50] as const;

export type T1PilotSize = (typeof T1_PILOT_SIZES)[number];

export interface T1Availability {
  total: number;
  unseen: number;
  possibleSizes: T1PilotSize[];
  needsConsent: boolean;
  availabilityRevision: string;
}

export interface T1FirstCheck {
  correct: boolean;
  selectedOption: number;
  revision: number;
}

export interface T1QuestionProjection {
  ordinal: number;
  prompt: string;
  options: string[];
  correctOption?: number | null;
  explanation?: string | null;
  reference?: string | null;
}

export interface T1QuestionView extends T1QuestionProjection {
  selectedOption: number | null;
  firstCheck: T1FirstCheck | null;
}

export interface T1AttemptQuestion extends T1QuestionProjection {
  selectedOption: number | null;
  firstCheck: T1FirstCheck | null;
}

export interface T1AttemptProjection {
  attemptId: string;
  presentationId: string;
  mode: T1PilotMode;
  deadline: null;
  size: number;
  status: 'in_progress' | 'submitted';
  revision: number;
  questions: T1AttemptQuestion[];
}

/** Respuesta cuando el intento ya no es consultable (`restore`, `submit`, `view`, `save`, `check`). */
export interface T1UnavailableProjection {
  processed: true;
  detailAvailable: false;
}

export type T1SubmitResult = T1Summary | T1UnavailableProjection;

export interface T1SaveResult {
  revision: number;
}

export interface T1CheckResult {
  revision: number;
  correct: boolean;
}

export interface T1Summary {
  attemptId: string;
  completedAt: string;
  correct: number;
  incorrect: number;
  blank: number;
  checked: number;
  gradedAtClose: number;
  score: number | null;
}

export interface T1Guide {
  url: string;
  expiresAt: string;
}

export type T1PilotErrorCode =
  | 'PILOT_ACCESS_REQUIRED'
  | 'ATTEMPT_NOT_FOUND'
  | 'QUESTION_NOT_FOUND'
  | 'INVALID_INPUT'
  | 'INVALID_SIZE'
  | 'UNKNOWN_ACTION'
  | 'ANSWER_REQUIRED'
  | 'ANSWER_LOCKED'
  | 'PRESENTATION_MISMATCH'
  | 'REVISION_CONFLICT'
  | 'ATTEMPT_UNAVAILABLE'
  | 'GUIDE_UNAVAILABLE'
  | 'CONSENT_REQUIRED'
  | 'INSUFFICIENT_QUESTIONS'
  | 'AVAILABILITY_CHANGED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INTERNAL_ERROR'
  | 'UNAUTHENTICATED'
  | 'AUTHENTICATION_ERROR'
  | 'INVALID_RESPONSE'
  | 'FUNCTION_ERROR';

export function isT1PilotSize(value: unknown): value is T1PilotSize {
  return typeof value === 'number' && (T1_PILOT_SIZES as readonly number[]).includes(value);
}
