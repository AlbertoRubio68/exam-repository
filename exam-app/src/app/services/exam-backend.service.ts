import { inject, Injectable } from '@angular/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AUTH_CLIENT } from './auth-client';
import { AnswerMap, ExamResult, readAnswer } from './exam-scoring';
import { ExamConfig, ExamQuestion } from '../models/exam.model';

/** Pregunta que puede recibir el navegador antes de entregar el intento. */
export type PublicExamQuestion = Omit<ExamQuestion, 'correctAnswer' | 'explanation'> & {
  /** La respuesta correcta nunca forma parte del payload de inicio. */
  correctAnswer?: never;
  /** Las explicaciones se entregan únicamente con el resultado corregido. */
  explanation?: never;
};

/** Contenido público de un examen iniciado; no contiene la clave de respuestas. */
export interface PublicExamConfig extends Omit<ExamConfig, 'questions'> {
  questions: PublicExamQuestion[];
}

/** Respuesta de `start-exam`. */
export interface StartExamResponse {
  attemptId: string;
  exam: PublicExamConfig;
  durationMinutes?: number;
  expiresAt?: string;
}

/** Respuesta enviada al backend para una pregunta. */
export interface AnswerSubmission {
  questionId: number | string;
  selectedOption: number | null;
}

/** Resultado calculado por `submit-exam`, incluida la explicación de cada pregunta. */
export type ServerExamResult = ExamResult;

/** Respuesta de `get-pdf-url`. */
export interface PdfUrlResponse {
  url: string;
  expiresAt?: string;
}

/** Error normalizado de una Edge Function de exámenes. */
export class ExamBackendError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined = undefined,
    readonly status: number | undefined = undefined,
  ) {
    super(message);
    this.name = 'ExamBackendError';
  }
}

/**
 * Cliente de la API server-side de exámenes.
 *
 * El navegador solo invoca Edge Functions con la sesión JWT actual. El contenido
 * y la corrección nunca se solicitan mediante los assets estáticos ni se calculan
 * en el cliente.
 */
@Injectable({ providedIn: 'root' })
export class ExamBackendService {
  private readonly client = inject<SupabaseClient>(AUTH_CLIENT);

  /** Comprueba entitlement, crea un intento y devuelve preguntas sin respuestas. */
  startExam(examId: string): Promise<StartExamResponse> {
    return this.invoke<StartExamResponse>('start-exam', { examId });
  }

  /** Persiste una selección en el intento activo del usuario. */
  saveAnswer(
    attemptId: string,
    questionId: number | string,
    selectedOption: number | null,
  ): Promise<void> {
    return this.invoke<void>('save-answer', {
      attemptId,
      questionId: String(questionId),
      selectedOption,
    });
  }

  /** Entrega el intento y recibe la corrección producida por el backend. */
  submitExam(
    attemptId: string,
    answers: readonly AnswerSubmission[] | AnswerMap,
  ): Promise<ServerExamResult> {
    const submissions: AnswerSubmission[] = Array.isArray(answers)
      ? answers.map((answer) => ({
          questionId: String(answer.questionId),
          selectedOption: answer.selectedOption,
        }))
      : answersForMap(answers as AnswerMap);
    return this.invoke<ServerExamResult>('submit-exam', { attemptId, answers: submissions });
  }

  /** Solicita una URL temporal para el PDF autorizado del intento. */
  getPdfUrl(attemptId: string, document: 'study' | 'questionnaire'): Promise<PdfUrlResponse> {
    return this.invoke<PdfUrlResponse>('get-pdf-url', { attemptId, document });
  }

  private async invoke<T>(functionName: string, body: Record<string, unknown>): Promise<T> {
    const response = await this.client.functions.invoke<T>(functionName, { body });
    if (response.error) {
      const error = response.error as {
        message?: string;
        status?: number;
        context?: { status?: number };
      };
      const status = error.status ?? error.context?.status;
      throw new ExamBackendError(
        error.message || 'No se ha podido completar la operación del examen.',
        undefined,
        status,
      );
    }
    if (response.data === null || response.data === undefined) {
      throw new ExamBackendError('El backend devolvió una respuesta vacía.');
    }
    return response.data;
  }
}

/**
 * Elimina explícitamente `correctAnswer` de un payload antes de entregarlo al
 * componente. No muta el objeto recibido y conserva referencias y explicaciones.
 */
export function stripAnswerKey(exam: ExamConfig): PublicExamConfig {
  return {
    ...exam,
    questions: exam.questions.map((source) => {
      const question = { ...source } as Partial<ExamQuestion>;
      delete question.correctAnswer;
      delete question.explanation;
      return question as PublicExamQuestion;
    }),
  };
}

function answersForMap(answers: AnswerMap): AnswerSubmission[] {
  const ids = answers instanceof Map ? [...answers.keys()] : Object.keys(answers).map(Number);
  return ids.map((questionId) => ({
    questionId: String(questionId),
    selectedOption: normalizeSelectedOption(readAnswer(answers, questionId)),
  }));
}

function normalizeSelectedOption(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}
