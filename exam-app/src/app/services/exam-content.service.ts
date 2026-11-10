import { defer, from, map, Observable, shareReplay } from 'rxjs';
import { inject, Injectable } from '@angular/core';
import { ExamConfig } from '../models/exam.model';
import { AUTH_CLIENT } from './auth-client';

/** Error devuelto cuando el backend no autoriza o no encuentra un examen. */
export interface ExamContentError {
  code: 'CONTENT_UNAUTHORIZED' | 'CONTENT_NOT_FOUND' | 'CONTENT_UNAVAILABLE';
  examId: string;
  cause?: unknown;
}

/**
 * Contenido completo entregado por la Edge Function `exam-content`.
 *
 * Las URLs de los PDF son firmadas y de corta duración; nunca son rutas de
 * Storage publicadas en el catálogo ni se almacenan en el bundle Angular.
 */
export type ExamContentResponse = ExamConfig;

/** Solicita preguntas y documentos únicamente a través del backend autorizado. */
@Injectable({ providedIn: 'root' })
export class ExamContentService {
  private readonly client = inject(AUTH_CLIENT);
  private readonly requests = new Map<string, Observable<ExamContentResponse>>();

  /**
   * Obtiene una versión actual del examen. Supabase adjunta la sesión al invoke
   * y la Edge Function comprueba la identidad y la entitlement antes de leer Storage.
   */
  loadExam(examId: string): Observable<ExamContentResponse> {
    const cached = this.requests.get(examId);
    if (cached) {
      return cached;
    }

    const request = defer(() =>
      from(
        this.client.functions.invoke<ExamContentResponse>('exam-content', {
          body: { examId },
        }),
      ),
    ).pipe(
      map(({ data, error }) => {
        if (error) {
          throw {
            code: this.mapErrorCode(error),
            examId,
            cause: error,
          } satisfies ExamContentError;
        }
        if (!data) {
          throw {
            code: 'CONTENT_UNAVAILABLE',
            examId,
          } satisfies ExamContentError;
        }
        return data;
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.requests.set(examId, request);
    return request;
  }

  /** Descarta una respuesta firmada para forzar una nueva URL y contenido. */
  invalidate(examId: string): void {
    this.requests.delete(examId);
  }

  private mapErrorCode(error: unknown): ExamContentError['code'] {
    const status =
      typeof error === 'object' && error !== null && 'context' in error
        ? (error.context as { status?: unknown } | undefined)?.status
        : undefined;
    if (status === 401 || status === 403) {
      return 'CONTENT_UNAUTHORIZED';
    }
    if (status === 404) {
      return 'CONTENT_NOT_FOUND';
    }

    const text =
      typeof error === 'object' && error !== null
        ? `${'name' in error ? String(error.name ?? '') : ''} ${
            'message' in error ? String(error.message ?? '') : ''
          }`.toLowerCase()
        : String(error).toLowerCase();
    return text.includes('401') || text.includes('403')
      ? 'CONTENT_UNAUTHORIZED'
      : text.includes('404')
        ? 'CONTENT_NOT_FOUND'
        : 'CONTENT_UNAVAILABLE';
  }
}
