#!/usr/bin/env node
/**
 * Materializa el resultado de la auditoría PDF sin inferir nuevos mapeos.
 * Solo las entradas cuyo anchor está presente conservan studyReference verificable;
 * las restantes quedan bloqueadas y se enumeran en el manifiesto unmapped.
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OFFICIAL_EXAM_SPECS } from "./study-reference-validation.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_ROOT = join(ROOT, "content-source");
const REPORT_PATH = join(
  SOURCE_ROOT,
  "references/official-exams-study-reference-report.json",
);
const MANIFEST_PATH = join(
  SOURCE_ROOT,
  "references/official-exams-unmapped-questions.json",
);
const BLOCK_REASON =
  "Anchor no localizado literalmente en la página declarada por PDF.js; requiere mapeo editorial.";

const report = JSON.parse(await readFile(REPORT_PATH, "utf8"));
if (!Array.isArray(report.entries) || report.entries.length !== 240) {
  throw new Error("El informe debe contener exactamente 240 referencias");
}

const byExam = new Map();
for (const entry of report.entries) {
  if (!byExam.has(entry.examId)) byExam.set(entry.examId, new Map());
  byExam.get(entry.examId).set(entry.questionId, entry);
}
const unmapped = report.entries
  .filter((entry) => !entry.anchorPresent)
  .map((entry) => ({
    examId: entry.examId,
    questionId: entry.questionId,
    page: entry.page,
    reason: BLOCK_REASON,
  }));

for (const spec of OFFICIAL_EXAM_SPECS) {
  const path = join(SOURCE_ROOT, spec.dataFile);
  const referencesPath = join(SOURCE_ROOT, spec.referencesFile);
  const exam = JSON.parse(await readFile(path, "utf8"));
  const references = JSON.parse(await readFile(referencesPath, "utf8"));
  const entries = byExam.get(spec.examId);
  const referencesById = new Map(references.map((reference) => [reference.id, reference]));
  if (!entries || exam.questions.length !== 80 || references.length !== 80) {
    throw new Error(`${spec.examId}: datos o informe incompletos`);
  }
  for (const question of exam.questions) {
    const evidence = entries.get(question.id);
    const reference = referencesById.get(question.id);
    if (!evidence || !reference) throw new Error(`${spec.examId}#${question.id}: informe ausente`);
    if (evidence.anchorPresent) {
      question.studyReference = {
        ...question.studyReference,
        status: "verified",
      };
      reference.status = "verified";
      delete reference.reason;
    } else {
      question.studyReference = {
        status: "unmapped",
        page: 0,
        label: "No mapeada · revisión editorial pendiente",
        reason: BLOCK_REASON,
      };
      reference.status = "unmapped";
      reference.reason = BLOCK_REASON;
    }
  }
  await writeFile(path, `${JSON.stringify(exam, null, 2)}\n`, "utf8");
  await writeFile(referencesPath, `${JSON.stringify(references, null, 2)}\n`, "utf8");
}

await writeFile(
  MANIFEST_PATH,
  `${JSON.stringify(
    {
      generatedFrom: "content-source/documents/guia-estudi-agentrural.pdf",
      validation: "scripts/study-reference-validation.mjs",
      unmapped,
    },
    null,
    2,
  )}\n`,
  "utf8",
);
console.log(`OK: ${unmapped.length} preguntas bloqueadas sin inventar mapeos`);
