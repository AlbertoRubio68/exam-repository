/**
 * Modelo de datos de un examen interactivo.
 *
 * Esquema de contenido entregado por la Edge Function autorizada. Los JSON de
 * origen viven en `content-source/` y no forman parte del bundle de producción.
 */

/** Referencia a la página del PDF de referencia asociada a una pregunta. */
export interface PdfReference {
  /** Número de página del PDF (1-based). */
  page: number;
  /** Etiqueta legible de la referencia, para mostrar en la interfaz. */
  label: string;
}

/**
 * Referencia a la página de la guía de estudio (`GUIA_ESTUDI_AGENTRURAL.pdf`) donde se
 * explica el contenido de la pregunta y su respuesta correcta.
 *
 * Es independiente de `ExamQuestion.pdfReference`, que se conserva como dato histórico
 * del cuadernillo del cuestionario y no se usa para el botón «Veure a la guia».
 */
export interface StudyReference {
  /** Estado de auditoría; `unmapped` bloquea la navegación y la publicación trazable. */
  status?: 'verified' | 'unmapped';
  /** Página física (1-based) del PDF de la guía de estudio. Es 0 cuando está bloqueada. */
  page: number;
  /** Tema / sección / título legible de la guía. */
  label: string;
  /** Texto de anclaje verificado en la guía, para trazabilidad. */
  anchor?: string;
  /** Motivo obligatorio cuando la referencia está bloqueada. */
  reason?: string;
  /** `true` cuando la asignación de página es aproximada y requiere revisión humana. */
  needsReview?: boolean;
}

/** Procedencia del origen oficial que alimenta un banco por tema. */
export interface QuestionProvenance {
  examId: string;
  questionId: number;
}

/** Evidencia documental usada para clasificar una pregunta por tema. */
export interface TopicReference extends QuestionProvenance {
  source: string;
  document: string;
  page: number;
  label: string;
  heading: string;
  status: 'verified' | 'unmapped';
}

/** Pregunta de tipo test con una única respuesta correcta. */
export interface ExamQuestion {
  /** Identificador de la pregunta. Único dentro del examen. */
  id: number;
  /** Enunciado de la pregunta. */
  question: string;
  /** Opciones de respuesta en orden (A, B, C, D...). */
  options: string[];
  /**
   * Índice (0-based) de la opción correcta dentro de `options`.
   * Es `null` cuando la pregunta fue anulada por la plantilla oficial y, por tanto, no puntúa.
   */
  correctAnswer: number | null;
  /** Página del PDF donde se encuentra la pregunta (dato histórico del cuadernillo). */
  pdfReference: PdfReference;
  /** Página de la guía de estudio donde se explica la pregunta y su respuesta correcta. */
  studyReference: StudyReference;
  /** Justificación o nota asociada a la respuesta correcta. */
  explanation: string;
  /** `true` si la plantilla oficial de corrección anula la pregunta (no puntúa). */
  annulled?: boolean;
  /** Orígenes oficiales conservados al deduplicar preguntas entre convocatorias. */
  provenance?: QuestionProvenance[];
  /** Encabezado y página que justifican la clasificación curricular. */
  topicReferences?: TopicReference[];
}

/** Configuración completa de un examen. */
export interface ExamConfig {
  /** Identificador del examen. */
  examId: string;
  /** Título mostrado al usuario. */
  title: string;
  /** URL firmada y temporal del PDF de referencia. */
  pdfUrl: string;
  /** URL firmada y temporal del PDF de la guía de estudio. */
  studyPdfUrl: string;
  /** Preguntas del examen en orden. */
  questions: ExamQuestion[];
}
