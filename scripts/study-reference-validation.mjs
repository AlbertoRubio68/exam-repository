#!/usr/bin/env node
/**
 * Comprueba cada referencia de guía contra el texto real de la guía PDF.
 *
 * PDF.js entrega fragmentos independientes para cada caja de texto. Se unen con
 * espacios antes de aplicar NFKC, whitespace, trim y límites Unicode; así la
 * comprobación conserva el orden y el contenido literal, pero tolera saltos de
 * línea físicos del PDF sin aceptar prefijos de otras palabras.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getDocument } from "../exam-app/node_modules/pdfjs-dist/legacy/build/pdf.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SOURCE_ROOT = join(ROOT, "content-source");
const DEFAULT_REPORT_PATH = join(
  DEFAULT_SOURCE_ROOT,
  "references/official-exams-study-reference-report.json",
);
const GUIDE_PATH = "documents/guia-estudi-agentrural.pdf";
const GUIDE_SOURCE_LABEL = `content-source/${GUIDE_PATH}`;

export const OFFICIAL_EXAM_SPECS = [
  {
    examId: "agents-rurals-01-20-model-a",
    dataFile: "data/official/agents-rurals-01-20-model-a.json",
    referencesFile:
      "references/agents-rurals-01-20-model-a-study-references.json",
  },
  {
    examId: "agents-rurals-04-22-model-a",
    dataFile: "data/official/agents-rurals-04-22-model-a.json",
    referencesFile:
      "references/agents-rurals-04-22-model-a-study-references.json",
  },
  {
    examId: "agents-rurals-01-24-model-a",
    dataFile: "data/official/agents-rurals-01-24-model-a.json",
    referencesFile:
      "references/agents-rurals-01-24-model-a-study-references.json",
  },
];

function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
}

/** Normaliza NFKC y whitespace; no hace inferencias ni cambia el contenido. */
export function normalizePdfText(value) {
  return String(value ?? "").normalize("NFKC").replace(/\s+/gu, " ").trim();
}

/** Devuelve si el anchor literal normalizado existe en la página declarada. */
export function assessStudyReference(reference, pageText) {
  if (!reference || typeof reference.anchor !== "string") return false;
  const anchor = normalizePdfText(reference.anchor);
  const page = normalizePdfText(pageText);
  if (anchor.length === 0 || page.length === 0) return false;

  const escapedAnchor = anchor.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const tokenCharacter = "[\\p{L}\\p{M}\\p{N}]";
  return new RegExp(
    `(?<!${tokenCharacter})${escapedAnchor}(?!${tokenCharacter})`,
    "u",
  ).test(page);
}

function isUnmapped(reference) {
  return reference?.status === "unmapped";
}

function isPublishedAsTraceable(reference) {
  return Boolean(
    reference &&
      !isUnmapped(reference) &&
      Number.isInteger(reference.page) &&
      reference.page > 0 &&
      typeof reference.anchor === "string" &&
      reference.anchor.trim(),
  );
}

function manifestEntries(rawManifest) {
  const entries = rawManifest?.unmapped;
  assertCondition(Array.isArray(entries), "El manifiesto unmapped no es un array");
  return entries.map((entry) => {
    if (typeof entry === "number") {
      return { questionId: entry, examId: undefined, reason: "No mapeada" };
    }
    assertCondition(
      entry && typeof entry === "object",
      "Entrada unmapped inválida",
    );
    return {
      examId: entry.examId,
      questionId: entry.questionId,
      reason: entry.reason,
    };
  });
}

function manifestKey(examId, questionId) {
  return `${examId}#${questionId}`;
}

/**
 * Construye un informe reproducible a partir de texto de páginas ya extraído.
 * La función no corrige datos: solo clasifica y devuelve errores de publicación.
 */
export function buildStudyReferenceReport({
  pageTexts,
  referencesByExam,
  examsById,
  unmapped,
}) {
  const manifest = manifestEntries({ unmapped });
  const manifestByKey = new Map();
  const errors = [];
  for (const entry of manifest) {
    const key = manifestKey(entry.examId, entry.questionId);
    if (manifestByKey.has(key)) errors.push(`Entrada unmapped duplicada: ${key}`);
    manifestByKey.set(key, entry);
  }

  const entries = [];
  for (const [examId, references] of referencesByExam) {
    const exam = examsById.get(examId);
    assertCondition(exam && Array.isArray(exam.questions), `${examId}: preguntas ausentes`);
    const questionsById = new Map(exam.questions.map((question) => [question.id, question]));
    for (const reference of references) {
      const key = manifestKey(examId, reference.id);
      const question = questionsById.get(reference.id);
      const pageText = pageTexts.get(reference.page) ?? "";
      const anchorPresent = assessStudyReference(reference, pageText);
      const publishedReference = question?.studyReference;
      const publishedAsTraceable = isPublishedAsTraceable(publishedReference);
      const declaredUnmapped = manifestByKey.has(key);
      const status = anchorPresent && !declaredUnmapped && publishedAsTraceable
        ? "verified"
        : "unmapped";
      const entry = {
        examId,
        questionId: reference.id,
        page: reference.page,
        anchor: reference.anchor,
        anchorPresent,
        publishedStatus: isUnmapped(publishedReference) ? "unmapped" : "verified",
        publishedAsTraceable,
        status,
        ...(declaredUnmapped
          ? { reason: manifestByKey.get(key).reason }
          : {}),
      };
      entries.push(entry);

      if (!question) {
        errors.push(`${key}: pregunta ausente en el examen`);
      } else if (!anchorPresent && publishedAsTraceable) {
        errors.push(`${key}: anchor ausente en página ${reference.page} pero publicado como verified`);
      } else if (!anchorPresent && !declaredUnmapped) {
        errors.push(`${key}: anchor ausente en página ${reference.page} sin bloqueo unmapped`);
      } else if (declaredUnmapped && publishedAsTraceable) {
        errors.push(`${key}: manifiesto unmapped pero studyReference sigue trazable`);
      } else if (declaredUnmapped && !isUnmapped(publishedReference)) {
        errors.push(`${key}: pregunta no marcada explícitamente como unmapped`);
      }
    }
    for (const question of exam.questions) {
      if (!references.some((reference) => reference.id === question.id)) {
        errors.push(`${manifestKey(examId, question.id)}: referencia de origen ausente`);
      }
    }
  }

  for (const entry of manifest) {
    if (!referencesByExam.get(entry.examId)?.some((reference) => reference.id === entry.questionId)) {
      errors.push(`${manifestKey(entry.examId, entry.questionId)}: unmapped sin referencia de origen`);
    }
  }

  const summary = {
    total: entries.length,
    verified: entries.filter((entry) => entry.status === "verified").length,
    unmapped: entries.filter((entry) => entry.status === "unmapped").length,
  };
  return { generatedFrom: GUIDE_SOURCE_LABEL, summary, entries, errors };
}

export async function verifyStudyReferenceReport({
  sourceRoot = DEFAULT_SOURCE_ROOT,
  reportPath = join(resolve(sourceRoot), "references/official-exams-study-reference-report.json"),
} = {}) {
  const report = await readJson(reportPath);
  assertCondition(
    Array.isArray(report.entries) && report.entries.length === 240,
    "El informe de studyReference debe contener 240 entradas",
  );
  const expectedSummary = {
    total: report.entries.length,
    verified: report.entries.filter((entry) => entry.status === "verified").length,
    unmapped: report.entries.filter((entry) => entry.status === "unmapped").length,
  };
  assertCondition(
    JSON.stringify(report.summary) === JSON.stringify(expectedSummary),
    "El resumen del informe studyReference no coincide con sus entradas",
  );
  const errors = [];
  for (const entry of report.entries) {
    if (entry.status === "verified" && (!entry.anchorPresent || !entry.publishedAsTraceable)) {
      errors.push(`${entry.examId}#${entry.questionId}: verified sin anchor presente y publicable`);
    }
    if (entry.status === "unmapped" && entry.publishedAsTraceable) {
      errors.push(`${entry.examId}#${entry.questionId}: unmapped publicado como trazable`);
    }
  }
  const manifest = await readJson(
    join(resolve(sourceRoot), "references/official-exams-unmapped-questions.json"),
  );
  const manifestKeys = new Set(
    manifestEntries(manifest).map((entry) => manifestKey(entry.examId, entry.questionId)),
  );
  const reportKeys = new Set(
    report.entries
      .filter((entry) => entry.status === "unmapped")
      .map((entry) => manifestKey(entry.examId, entry.questionId)),
  );
  if (manifestKeys.size !== reportKeys.size || [...manifestKeys].some((key) => !reportKeys.has(key))) {
    errors.push("El manifiesto unmapped no coincide con el informe studyReference");
  }
  for (const spec of OFFICIAL_EXAM_SPECS) {
    const exam = await readJson(join(resolve(sourceRoot), spec.dataFile));
    for (const question of exam.questions ?? []) {
      const entry = report.entries.find(
        (candidate) => candidate.examId === spec.examId && candidate.questionId === question.id,
      );
      const status = question.studyReference?.status === "unmapped" ? "unmapped" : "verified";
      if (!entry || entry.status !== status) {
        errors.push(`${spec.examId}#${question.id}: estado publicado distinto del informe`);
      }
    }
  }
  if (errors.length > 0) {
    throw new Error(`Gate determinista de studyReference fallido:\n${errors.join("\n")}`);
  }
  return report;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function extractGuidePages(sourceRoot, pageNumbers) {
  const pdfPath = join(sourceRoot, GUIDE_PATH);
  const loadingTask = getDocument({
    data: new Uint8Array(await readFile(pdfPath)),
    useSystemFonts: false,
  });
  const pdf = await loadingTask.promise;
  const pageTexts = new Map();
  for (const pageNumber of [...pageNumbers].sort((a, b) => a - b)) {
    assertCondition(
      Number.isInteger(pageNumber) && pageNumber >= 1 && pageNumber <= pdf.numPages,
      `Página de guía fuera de rango: ${pageNumber}`,
    );
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items
      .filter((item) => typeof item.str === "string")
      .map((item) => item.str)
      .join(" ");
    pageTexts.set(pageNumber, text);
    page.cleanup();
  }
  await pdf.cleanup();
  await loadingTask.destroy();
  return { pageTexts, pageCount: pdf.numPages };
}

/** Extrae la guía y valida los tres Model A contra los JSON privados. */
export async function verifyStudyReferences({
  sourceRoot = DEFAULT_SOURCE_ROOT,
  reportPath = join(resolve(sourceRoot), "references/official-exams-study-reference-report.json"),
} = {}) {
  const referencesByExam = new Map();
  const examsById = new Map();
  const allPages = new Set();
  for (const spec of OFFICIAL_EXAM_SPECS) {
    const references = await readJson(join(sourceRoot, spec.referencesFile));
    const exam = await readJson(join(sourceRoot, spec.dataFile));
    assertCondition(Array.isArray(references) && references.length === 80, `${spec.examId}: se esperaban 80 referencias`);
    referencesByExam.set(spec.examId, references);
    examsById.set(spec.examId, exam);
    references.forEach((reference) => allPages.add(reference.page));
  }
  const manifest = await readJson(join(sourceRoot, "references/official-exams-unmapped-questions.json"));
  const { pageTexts, pageCount } = await extractGuidePages(sourceRoot, allPages);
  const report = buildStudyReferenceReport({
    pageTexts,
    referencesByExam,
    examsById,
    unmapped: manifest.unmapped,
  });
  report.pageCount = pageCount;
  report.guide = GUIDE_PATH;
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  assertCondition(report.summary.total === 240, `Se esperaban 240 referencias y se obtuvieron ${report.summary.total}`);
  if (report.errors.length > 0) {
    throw new Error(
      `Validación de studyReference fallida (${report.errors.length} errores; ${report.summary.unmapped} unmapped):\n${report.errors.join("\n")}`,
    );
  }
  return report;
}

function parseArgs(argv) {
  const args = { sourceRoot: DEFAULT_SOURCE_ROOT, reportPath: DEFAULT_REPORT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--source") args.sourceRoot = resolve(argv[++index]);
    else if (value === "--report") args.reportPath = resolve(argv[++index]);
    else throw new Error(`Argumento desconocido: ${value}`);
  }
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await verifyStudyReferences(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(report.summary));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
