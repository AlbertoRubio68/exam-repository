#!/usr/bin/env node
/**
 * Actualiza los bancos privados por tema desde los Model A oficiales.
 *
 * El modo predeterminado es dry-run. Solo `--apply` escribe en content-source;
 * nunca escribe en exam-app/public ni contacta Supabase.
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { getDocument } from "../exam-app/node_modules/pdfjs-dist/legacy/build/pdf.mjs";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SOURCE_ROOT = join(ROOT, "content-source");
const DEFAULT_REPORT_PATH = join(
  DEFAULT_SOURCE_ROOT,
  "references/topic-bank-update-report.json",
);
const DEFAULT_PENDING_PATH = join(
  DEFAULT_SOURCE_ROOT,
  "references/topic-bank-pending.json",
);
const OFFICIAL_EXAM_IDS = [
  "agents-rurals-01-20-model-a",
  "agents-rurals-04-22-model-a",
  "agents-rurals-01-24-model-a",
];
const TOPIC_LABEL = /^Temari (general|específic) · Tema (\d+) · (.+)$/u;
const TOPIC_HEADING = /(?:Temari )?(general|específic)\s*[-·]\s*Tema\s+(\d+)(?:\s*[·.]\s*(.*))?/iu;

function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function parseArgs(argv) {
  const args = {
    sourceRoot: DEFAULT_SOURCE_ROOT,
    reportPath: DEFAULT_REPORT_PATH,
    pendingPath: DEFAULT_PENDING_PATH,
    apply: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--source") args.sourceRoot = resolve(argv[++index]);
    else if (value === "--report") args.reportPath = resolve(argv[++index]);
    else if (value === "--pending") args.pendingPath = resolve(argv[++index]);
    else if (value === "--apply") args.apply = true;
    else if (value === "--dry-run") args.apply = false;
    else throw new Error(`Argumento desconocido: ${value}`);
  }
  return args;
}

/** Extrae el destino únicamente de un encabezado de la guía ya documentado. */
export function parseTopicLabel(label) {
  if (typeof label !== "string") return null;
  const match = label.match(TOPIC_LABEL);
  if (!match) return null;
  const type = match[1] === "general" ? "general" : "específic";
  const number = Number(match[2]);
  if (!Number.isInteger(number) || number < 1) return null;
  return {
    topicId: `tema-${type === "general" ? "general" : "especific"}-${number}`,
    type: type === "general" ? "general" : "specific",
    number,
    heading: match[3],
  };
}

/**
 * Lee el encabezado de la fuente de referencias. Cuando la etiqueta quedó
 * reducida a «Guia d'estudi · pàgina N», el anchor conserva el encabezado
 * literal de la guía y sigue siendo una evidencia documental auditable.
 */
export function parseTopicEvidence({ label, anchor, pageHeading } = {}) {
  const fromLabel = parseTopicLabel(label);
  if (fromLabel) return fromLabel;
  const candidates = [anchor, pageHeading].filter((value) => typeof value === "string");
  const match = candidates.map((value) => value.match(TOPIC_HEADING)).find(Boolean);
  if (!match) return null;
  const type = match[1].toLocaleLowerCase() === "general" ? "general" : "specific";
  const number = Number(match[2]);
  if (!Number.isInteger(number) || number < 1) return null;
  return {
    topicId: `tema-${type === "general" ? "general" : "especific"}-${number}`,
    type,
    number,
    heading: match[3]?.trim() || `Tema ${number}`,
  };
}

function normalize(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase();
}

/** Huella estable de la pregunta, sin mezclar la procedencia o la guía. */
export function canonicalQuestionFingerprint(question) {
  return JSON.stringify([
    normalize(question.question),
    (question.options ?? []).map(normalize),
    question.correctAnswer,
    question.annulled === true,
  ]);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function ensureArrayProperty(question, name) {
  if (!Array.isArray(question[name])) question[name] = [];
  return question[name];
}

function addUniqueProvenance(question, provenance, topicReference) {
  const provenanceEntries = ensureArrayProperty(question, "provenance");
  if (!provenanceEntries.some(
    (entry) => entry.examId === provenance.examId && entry.questionId === provenance.questionId,
  )) {
    provenanceEntries.push(provenance);
  }
  const topicReferences = ensureArrayProperty(question, "topicReferences");
  if (!topicReferences.some(
    (entry) => entry.examId === topicReference.examId && entry.questionId === topicReference.questionId,
  )) {
    topicReferences.push(topicReference);
  }
}

function topicReferenceFor({ examId, question, reference, referencesFile, parsed }) {
  const studyReference = question.studyReference ?? {};
  const page = reference?.page ?? studyReference.page;
  const label = reference?.label ?? studyReference.label;
  const status = reference?.status ?? studyReference.status ?? "verified";
  assertCondition(Number.isInteger(page) && page > 0, `${examId}#${question.id}: página documental ausente`);
  assertCondition(typeof label === "string" && parsed, `${examId}#${question.id}: encabezado de tema inválido`);
  return {
    examId,
    questionId: question.id,
    source: referencesFile ?? "question.studyReference",
    document: "content-source/documents/guia-estudi-agentrural.pdf",
    page,
    label,
    heading: parsed.heading,
    status,
  };
}

function emptyTopicStats() {
  return { sourceQuestions: 0, classified: 0, excluded: 0, duplicates: 0, added: 0 };
}

/**
 * Genera cambios y conteos sin escribir. `referencesByExam` debe provenir de
 * los manifiestos privados de referencias; si se omite, solo sirve para tests.
 */
export function buildTopicBankPlan({ officialExams, existingTopics, referencesByExam = new Map(), referencesFiles = new Map(), pageHeadings = new Map() }) {
  assertCondition(Array.isArray(officialExams), "officialExams debe ser un array");
  const topicUpdates = new Map([...existingTopics.entries()].map(([id, topic]) => [id, clone(topic)]));
  const fingerprintLocations = new Map();
  for (const [topicId, topic] of topicUpdates) {
    for (const question of topic.questions ?? []) {
      const fingerprint = canonicalQuestionFingerprint(question);
      if (!fingerprintLocations.has(fingerprint)) fingerprintLocations.set(fingerprint, { topicId, question });
    }
  }

  const statsByTopic = new Map();
  const pending = [];
  const totals = { sourceQuestions: 0, classified: 0, excluded: 0, duplicates: 0, added: 0 };
  const officialKeys = new Set();

  for (const exam of officialExams) {
    assertCondition(typeof exam.examId === "string" && Array.isArray(exam.questions), "Examen oficial inválido");
    const references = referencesByExam.get(exam.examId) ?? [];
    const referencesById = new Map(references.map((reference) => [reference.id, reference]));
    for (const question of exam.questions) {
      const key = `${exam.examId}#${question.id}`;
      assertCondition(!officialKeys.has(key), `Procedencia oficial duplicada: ${key}`);
      officialKeys.add(key);
      totals.sourceQuestions += 1;

      const reference = referencesById.get(question.id);
      const label = reference?.label ?? question.studyReference?.label;
      const parsed = parseTopicEvidence({
        label,
        anchor: reference?.anchor ?? question.studyReference?.anchor,
        pageHeading: pageHeadings.get(reference?.page ?? question.studyReference?.page),
      });
      const page = reference?.page ?? question.studyReference?.page;
      if (!parsed || !Number.isInteger(page) || page < 1) {
        totals.excluded += 1;
        const reason = !parsed
          ? "No existe un encabezado documental Temari ... Tema N verificable."
          : "La fuente documental no aporta una página positiva para el encabezado.";
        pending.push({ examId: exam.examId, questionId: question.id, page: page ?? null, reason });
        continue;
      }

      totals.classified += 1;
      if (!statsByTopic.has(parsed.topicId)) statsByTopic.set(parsed.topicId, emptyTopicStats());
      const stats = statsByTopic.get(parsed.topicId);
      stats.sourceQuestions += 1;
      stats.classified += 1;
      const target = topicUpdates.get(parsed.topicId);
      if (!target) {
        totals.excluded += 1;
        totals.classified -= 1;
        stats.excluded += 1;
        stats.classified -= 1;
        pending.push({
          examId: exam.examId,
          questionId: question.id,
          topicId: parsed.topicId,
          page,
          reason: "El encabezado documental apunta a un banco de tema ausente en el catálogo.",
        });
        continue;
      }

      const referencesFile = referencesFiles.get(exam.examId);
      const topicReference = topicReferenceFor({ examId: exam.examId, question, reference, referencesFile, parsed });
      const provenance = { examId: exam.examId, questionId: question.id };
      const fingerprint = canonicalQuestionFingerprint(question);
      const existing = fingerprintLocations.get(fingerprint);
      if (existing) {
        stats.duplicates += 1;
        totals.duplicates += 1;
        addUniqueProvenance(existing.question, provenance, topicReference);
        continue;
      }

      const imported = clone(question);
      delete imported.id;
      imported.id = Math.max(0, ...(target.questions ?? []).map((item) => Number(item.id) || 0)) + 1;
      imported.provenance = [provenance];
      imported.topicReferences = [topicReference];
      target.questions.push(imported);
      fingerprintLocations.set(fingerprint, { topicId: parsed.topicId, question: imported });
      stats.added += 1;
      totals.added += 1;
    }
  }

  const byTopic = Object.fromEntries([...statsByTopic.entries()].sort(([left], [right]) => left.localeCompare(right)));
  return {
    topicUpdates,
    pending,
    report: {
      generatedFrom: "content-source/documents/guia-estudi-agentrural.pdf headers + content-source/references/*-study-references.json page",
      sourceExams: officialExams.map((exam) => exam.examId),
      totals,
      byTopic,
      excluded: pending.length,
    },
  };
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function extractGuideTopicHeadings(sourceRoot, pages) {
  const pdfPath = join(sourceRoot, "documents/guia-estudi-agentrural.pdf");
  const loadingTask = getDocument({ data: new Uint8Array(await readFile(pdfPath)), useSystemFonts: false });
  const pdf = await loadingTask.promise;
  const requested = new Set(pages);
  const headings = new Map();
  const pattern = /(?:Temari )?(General|Específic)\s*[-·]\s*Tema\s+\d+/giu;
  let currentHeading = null;
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const text = (await page.getTextContent()).items
      .filter((item) => typeof item.str === "string")
      .map((item) => item.str)
      .join(" ");
    const heading = [...text.matchAll(pattern)][0]?.[0];
    if (heading) currentHeading = heading;
    if (requested.has(pageNumber) && currentHeading) headings.set(pageNumber, currentHeading);
    page.cleanup();
  }
  await pdf.cleanup();
  await loadingTask.destroy();
  return headings;
}

async function run(args) {
  const sourceRoot = resolve(args.sourceRoot);
  const catalogPath = join(sourceRoot, "data/exam-catalog.json");
  const catalog = await readJson(catalogPath);
  assertCondition(Array.isArray(catalog), "Catálogo inválido");
  const officialItems = catalog.filter((item) => OFFICIAL_EXAM_IDS.includes(item.id));
  assertCondition(officialItems.length === OFFICIAL_EXAM_IDS.length, "El catálogo no contiene los tres Model A oficiales");
  const topicItems = catalog.filter((item) => item.category === "topic");
  const existingTopics = new Map();
  for (const item of topicItems) existingTopics.set(item.id, await readJson(join(sourceRoot, item.dataFile)));

  const officialExams = [];
  const referencesByExam = new Map();
  const referencesFiles = new Map();
  for (const item of officialItems) {
    officialExams.push(await readJson(join(sourceRoot, item.dataFile)));
    const referencesFile = `references/${item.id}-study-references.json`;
    referencesByExam.set(item.id, await readJson(join(sourceRoot, referencesFile)));
    referencesFiles.set(item.id, `content-source/${referencesFile}`);
  }

  const pages = new Set([...referencesByExam.values()].flat().map((reference) => reference.page));
  const pageHeadings = await extractGuideTopicHeadings(sourceRoot, pages);
  const plan = buildTopicBankPlan({ officialExams, existingTopics, referencesByExam, referencesFiles, pageHeadings });
  const updatedCatalog = catalog.map((item) => {
    const topic = plan.topicUpdates.get(item.id);
    return topic ? { ...item, questionCount: topic.questions.length } : item;
  });
  const output = {
    dryRun: !args.apply,
    report: plan.report,
    pending: plan.pending,
    catalogQuestionCounts: updatedCatalog.filter((item) => item.category === "topic").map(({ id, questionCount }) => ({ id, questionCount })),
  };

  if (args.apply) {
    for (const item of topicItems) {
      await writeFile(join(sourceRoot, item.dataFile), `${JSON.stringify(plan.topicUpdates.get(item.id), null, 2)}\n`, "utf8");
    }
    await writeFile(catalogPath, `${JSON.stringify(updatedCatalog, null, 2)}\n`, "utf8");
    await writeFile(args.reportPath, `${JSON.stringify(plan.report, null, 2)}\n`, "utf8");
    await writeFile(args.pendingPath, `${JSON.stringify({ generatedFrom: plan.report.generatedFrom, pending: plan.pending }, null, 2)}\n`, "utf8");
  }
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await run(parseArgs(process.argv.slice(2))), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
