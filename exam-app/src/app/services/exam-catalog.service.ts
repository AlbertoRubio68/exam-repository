import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { Observable, shareReplay, switchMap, tap, throwError } from 'rxjs';
import { ExamCatalogCategory, ExamCatalogItem } from '../models/exam-catalog.model';
import { ExamConfig } from '../models/exam.model';

/** Error estructurado al pedir un examen que no puede iniciarse. */
export interface ExamCatalogError {
  code: 'EXAM_NOT_FOUND' | 'EXAM_NOT_AVAILABLE';
  examId: string;
}

/**
 * Fuente única del catálogo y de los JSON de preguntas.
 *
 * Todas las rutas se mantienen relativas al `base href`; de ese modo Angular
 * resuelve `data/...` tanto en desarrollo como en GitHub Pages.
 */
@Injectable({ providedIn: 'root' })
export class ExamCatalogService {
  private readonly http = inject(HttpClient);
  private readonly catalogSignal = signal<readonly ExamCatalogItem[]>([]);
  private catalogRequest: Observable<readonly ExamCatalogItem[]> | null = null;

  /** Catálogo cargado actualmente. */
  readonly catalog = this.catalogSignal.asReadonly();

  /** Obtiene el catálogo remoto una sola vez y conserva la respuesta en memoria. */
  loadCatalog(): Observable<readonly ExamCatalogItem[]> {
    if (!this.catalogRequest) {
      this.catalogRequest = this.http.get<ExamCatalogItem[]>('data/exam-catalog.json').pipe(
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

  /**
   * Carga dinámicamente las preguntas descritas por `examId`.
   *
   * El catálogo se solicita antes de resolver la ruta del JSON, evitando que un
   * identificador de URL pueda apuntar a un fichero arbitrario.
   */
  loadExam(examId: string): Observable<ExamConfig> {
    return this.loadCatalog().pipe(
      switchMap((items) => {
        const item = items.find((candidate) => candidate.id === examId);
        if (!item) {
          return throwError((): ExamCatalogError => ({ code: 'EXAM_NOT_FOUND', examId }));
        }
        if (!item.available) {
          return throwError((): ExamCatalogError => ({ code: 'EXAM_NOT_AVAILABLE', examId }));
        }
        return this.http.get<ExamConfig>(item.dataFile);
      }),
    );
  }
}
