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
  available: boolean;
  /** Ruta relativa al JSON de preguntas, resuelta contra el base href. */
  dataFile: string;
  /** Ruta relativa al PDF asociado, o `null` si todavía no existe. */
  pdfFile: string | null;
}
