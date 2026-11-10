/** Categorías disponibles en el hub de exámenes. */
export type ExamCatalogCategory = 'official' | 'topic' | 'generated';

/** Metadatos publicados para un examen del catálogo. */
export interface ExamCatalogItem {
  id: string;
  title: string;
  subtitle: string;
  category: ExamCatalogCategory;
  questionCount: number;
  durationMinutes: number;
  /** Indica si el examen puede iniciarse con el contenido autorizado actual. */
  available: boolean;
}
