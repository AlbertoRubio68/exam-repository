import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { HttpError, asRecord } from "./http.ts";

export const DEFAULT_STUDY_PDF_PATH = "guides/guia-estudi-agentrural.pdf";
export const SIGNED_PDF_URL_TTL_SECONDS = 60 * 60;

export interface ExamContent {
  examId?: string;
  title?: string;
  pdfUrl?: string;
  studyPdfUrl?: string;
  studyPdfPath?: string;
  questions?: ExamContentQuestion[];
  [key: string]: unknown;
}

export interface ExamContentQuestion {
  id: number | string;
  question: string;
  options: string[];
  correctAnswer?: number | null;
  annulled?: boolean;
  pdfReference?: Record<string, unknown>;
  studyReference?: Record<string, unknown>;
  explanation?: string;
  [key: string]: unknown;
}

export async function loadContent(
  admin: SupabaseClient,
  contentPath: string,
): Promise<ExamContent> {
  const { data, error } = await admin.storage
    .from("exam-content")
    .download(contentPath);
  if (error || !data)
    throw new HttpError(
      "No se ha podido cargar el contenido.",
      500,
      "CONTENT_UNAVAILABLE",
    );
  let parsed: unknown;
  try {
    parsed = JSON.parse(await data.text());
  } catch {
    throw new HttpError(
      "El contenido del examen no es válido.",
      500,
      "CONTENT_INVALID",
    );
  }
  const content = asRecord(parsed) as ExamContent;
  if (!Array.isArray(content.questions)) {
    throw new HttpError(
      "El examen no contiene preguntas válidas.",
      500,
      "CONTENT_INVALID",
    );
  }
  return content;
}

export function publicContent(
  content: ExamContent,
  examId: string,
  title: string,
  pdfUrl: string,
  studyPdfUrl: string,
): Record<string, unknown> {
  return {
    examId,
    title: content.title || title,
    pdfUrl,
    studyPdfUrl,
    questions: (content.questions ?? []).map((question) => ({
      id: question.id,
      question: question.question,
      options: question.options,
      pdfReference: question.pdfReference ?? {},
      studyReference: question.studyReference ?? {},
      ...(question.annulled === true ? { annulled: true } : {}),
    })),
  };
}

export function findQuestion(
  content: ExamContent,
  questionId: string,
): ExamContentQuestion {
  const question = (content.questions ?? []).find(
    (candidate) => String(candidate.id) === questionId,
  );
  if (!question)
    throw new HttpError(
      "La pregunta no pertenece a este examen.",
      400,
      "INVALID_QUESTION",
    );
  return question;
}

export async function createSignedUrl(
  admin: SupabaseClient,
  path: string | null | undefined,
  expiresIn = 600,
): Promise<string> {
  if (!path) return "";
  const { data, error } = await admin.storage
    .from("exam-content")
    .createSignedUrl(path, expiresIn);
  if (error || !data?.signedUrl) {
    throw new HttpError(
      "No se ha podido autorizar el documento.",
      500,
      "PDF_UNAVAILABLE",
    );
  }
  return data.signedUrl;
}

export function studyPath(
  content: ExamContent,
  questionnairePath: string | null,
): string | null {
  const path = content.studyPdfPath;
  return typeof path === "string" && path.trim()
    ? path
    : questionnairePath || DEFAULT_STUDY_PDF_PATH;
}

export function scoreForResult(correct: number, computable: number): number {
  return computable > 0 ? Math.round((correct / computable) * 1000) / 100 : 0;
}
