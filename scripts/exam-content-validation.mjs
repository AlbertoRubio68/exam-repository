import { access, readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function stableId(value) {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const CANONICAL_PDF_URL = /^documents\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.pdf$/;

function sourcePath(sourceRoot, relativePath, label) {
  assertCondition(
    typeof relativePath === "string" &&
      relativePath.length > 0 &&
      !isAbsolute(relativePath),
    `${label}: ruta inválida`,
  );
  const root = `${resolve(sourceRoot)}/`;
  const candidate = resolve(sourceRoot, relativePath);
  assertCondition(candidate.startsWith(root), `${label}: ruta fuera de content-source`);
  return candidate;
}

async function assertFile(path, label) {
  try {
    await access(path);
  } catch {
    throw new Error(`${label}: el fichero no existe o está ausente (${path})`);
  }
}

export async function validateCatalogItem(item, sourceRoot) {
  assertCondition(item && typeof item.id === "string", "Entrada de catálogo inválida");
  const dataPath = sourcePath(sourceRoot, item.dataFile, `${item.id} dataFile`);
  await assertFile(dataPath, `${item.id} dataFile`);
  if (item.pdfFile) {
    await assertFile(
      sourcePath(sourceRoot, item.pdfFile, `${item.id} pdfFile`),
      `${item.id} PDF de cuestionario`,
    );
  }
  if (item.correctionPdfFile) {
    await assertFile(
      sourcePath(sourceRoot, item.correctionPdfFile, `${item.id} correctionPdfFile`),
      `${item.id} PDF de plantilla`,
    );
  }
  return JSON.parse(await readFile(dataPath, "utf8"));
}

export function validateExamConfig(exam, item) {
  assertCondition(
    exam &&
      stableId(exam.examId) === stableId(item.id) &&
      Array.isArray(exam.questions),
    `El JSON ${item.id} no cumple el esquema ExamConfig`,
  );
  assertCondition(
    typeof exam.pdfUrl === "string" && CANONICAL_PDF_URL.test(exam.pdfUrl),
    `${item.id}: pdfUrl no usa la ruta relativa canónica documents/...pdf`,
  );
  assertCondition(
    exam.questions.length === item.questionCount,
    `${item.id}: el catálogo declara ${item.questionCount} preguntas y el JSON contiene ${exam.questions.length}`,
  );
  const ids = new Set();
  for (const [index, question] of exam.questions.entries()) {
    assertCondition(
      question && Number.isInteger(question.id),
      `${item.id}: pregunta ${index + 1} con ID inválido`,
    );
    assertCondition(!ids.has(question.id), `${item.id}: pregunta ${question.id} con ID duplicado`);
    ids.add(question.id);
    assertCondition(question.id === index + 1, `${item.id}: se esperaba la pregunta ${index + 1}`);
    assertCondition(
      typeof question.question === "string" && question.question.trim(),
      `${item.id}: pregunta ${question.id} sin enunciado`,
    );
    assertCondition(
      Array.isArray(question.options) && question.options.length === 4 &&
        question.options.every((option) => typeof option === "string" && option.trim()),
      `${item.id}: pregunta ${question.id} sin cuatro opciones válidas`,
    );
    const annulled = question.annulled === true;
    assertCondition(
      (annulled && question.correctAnswer === null) ||
        (!annulled &&
          Number.isInteger(question.correctAnswer) &&
          question.correctAnswer >= 0 &&
          question.correctAnswer < question.options.length),
      `${item.id}: pregunta ${question.id} con respuesta inválida`,
    );
    assertCondition(
      Number.isInteger(question.pdfReference?.page) && question.pdfReference.page > 0,
      `${item.id}: pregunta ${question.id} sin página de cuestionario`,
    );
    const studyReference = question.studyReference;
    const unmapped = studyReference?.status === "unmapped";
    assertCondition(
      studyReference &&
        typeof studyReference.label === "string" &&
        studyReference.label.trim() &&
        (unmapped
          ? typeof studyReference.reason === "string" &&
            studyReference.reason.trim() &&
            studyReference.page === 0 &&
            !studyReference.anchor
          : Number.isInteger(studyReference.page) &&
            studyReference.page > 0 &&
            typeof studyReference.anchor === "string" &&
            studyReference.anchor.trim()),
      unmapped
        ? `${item.id}: pregunta ${question.id} bloqueada con anchor publicable o motivo ausente`
        : `${item.id}: pregunta ${question.id} sin referencia de guía completa`,
    );
    assertCondition(
      typeof question.explanation === "string" && question.explanation.trim(),
      `${item.id}: pregunta ${question.id} sin explicación de procedencia`,
    );
  }
  return true;
}
