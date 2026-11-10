import { defer, from, Observable, of, shareReplay, switchMap, tap, throwError } from 'rxjs';
import { inject, Injectable, signal } from '@angular/core';
import { ExamCatalogCategory, ExamCatalogItem } from '../models/exam-catalog.model';
import { AUTH_CLIENT } from './auth-client';

/** Error estructurado al pedir un examen que no puede iniciarse. */
export interface ExamCatalogError {
  code: 'EXAM_NOT_FOUND' | 'EXAM_NOT_AVAILABLE';
  examId: string;
}

type CatalogRow = {
  id: string;
  title: string;
  subtitle: string | null;
  category: ExamCatalogCategory;
  question_count: number;
  duration_minutes: number | null;
  available: boolean;
};

/**
 * Fuente del catálogo público. Solo consulta metadatos de `exam_catalog` mediante
 * Supabase; el contenido de preguntas nunca forma parte de esta respuesta.
 */
@Injectable({ providedIn: 'root' })
export class ExamCatalogService {
  private readonly client = inject(AUTH_CLIENT);
  private readonly catalogSignal = signal<readonly ExamCatalogItem[]>([]);
  private catalogRequest: Observable<readonly ExamCatalogItem[]> | null = null;

  /** Catálogo cargado actualmente. */
  readonly catalog = this.catalogSignal.asReadonly();

  /** Obtiene el catálogo remoto una sola vez y conserva la respuesta en memoria. */
  loadCatalog(): Observable<readonly ExamCatalogItem[]> {
    if (!this.catalogRequest) {
      this.catalogRequest = defer(() =>
        from(
          this.client
            .from('exam_catalog')
            .select('id,title,subtitle,category,question_count,duration_minutes,available')
            .order('id'),
        ),
      ).pipe(
        switchMap(({ data, error }) =>
          error
            ? throwError(() => error)
            : of((data ?? []).map((row) => this.toCatalogItem(row as CatalogRow))),
        ),
        tap((items) => this.catalogSignal.set(items)),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
    }

    return this.catalogRequest;
  }

  /** Devuelve las entradas cargadas (vacío antes de `loadCatalog()`). */
  getAll(): readonly ExamCatalogItem[] {
    return this.catalogSignal();
  }

  /** Filtra las entradas cargadas por categoría. */
  filterByCategory(category: ExamCatalogCategory): readonly ExamCatalogItem[] {
    return this.catalogSignal().filter((item) => item.category === category);
  }

  /** Busca una entrada por su identificador estable. */
  findById(id: string): ExamCatalogItem | undefined {
    return this.catalogSignal().find((item) => item.id === id);
  }

  /** Alias semántico para consumidores que prefieren la nomenclatura `getById`. */
  getById(id: string): ExamCatalogItem | undefined {
    return this.findById(id);
  }

  private toCatalogItem(row: CatalogRow): ExamCatalogItem {
    return {
      id: row.id,
      title: row.title,
      subtitle: row.subtitle ?? '',
      category: row.category,
      questionCount: row.question_count,
      durationMinutes: row.duration_minutes ?? 0,
      available: row.available,
    };
  }
}
