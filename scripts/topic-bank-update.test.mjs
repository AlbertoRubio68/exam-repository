import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildTopicBankPlan,
  canonicalQuestionFingerprint,
  parseTopicLabel,
  parseTopicEvidence,
} from "./topic-bank-update.mjs";

const question = (overrides = {}) => ({
  id: 1,
  question: "Pregunta oficial",
  options: ["A", "B", "C", "D"],
  correctAnswer: 0,
  pdfReference: { page: 1, label: "Qüestionari" },
  studyReference: {
    status: "verified",
    page: 100,
    label: "Temari específic · Tema 2 · 2.1 Secció documental",
    anchor: "fragment literal",
  },
  explanation: "Plantilla oficial",
  ...overrides,
});

const topic = (overrides = {}) => ({
  examId: "tema-especific-2",
  title: "Tema 2",
  pdfUrl: "documents/guia-estudi-agentrural.pdf",
  questions: [],
  ...overrides,
});

describe("topic-bank-update", () => {
  it("extrae únicamente encabezados documentales con tipo y número de tema", () => {
    assert.deepEqual(parseTopicLabel("Temari general · Tema 4 · 4.8 Igualtat"), {
      topicId: "tema-general-4",
      type: "general",
      number: 4,
      heading: "4.8 Igualtat",
    });
    assert.equal(parseTopicLabel("Tema 4 segons la pregunta"), null);
    assert.equal(parseTopicEvidence({
      label: "Guia d'estudi · pàgina 316",
      anchor: "... Temari Específic - Tema 8 8.2. Apartat ...",
    }).topicId, "tema-especific-8");
  });

  it("clasifica por label, conserva provenance y excluye una referencia sin encabezado", () => {
    const result = buildTopicBankPlan({
      officialExams: [
        {
          examId: "agents-rurals-01-20-model-a",
          questions: [
            question(),
            question({
              id: 2,
              studyReference: { status: "unmapped", page: 0, label: "No mapeada", reason: "pendiente" },
            }),
          ],
        },
      ],
      existingTopics: new Map([["tema-especific-2", topic()]]),
    });

    assert.equal(result.report.totals.sourceQuestions, 2);
    assert.equal(result.report.totals.classified, 1);
    assert.equal(result.report.totals.excluded, 1);
    assert.equal(result.report.totals.duplicates, 0);
    assert.equal(result.topicUpdates.get("tema-especific-2").questions.length, 1);
    assert.deepEqual(result.topicUpdates.get("tema-especific-2").questions[0].provenance, [
      { examId: "agents-rurals-01-20-model-a", questionId: 1 },
    ]);
    assert.equal(result.pending[0].questionId, 2);
  });

  it("deduplica por contenido y conserva todas las procedencias", () => {
    const first = question();
    const second = question({ id: 9, studyReference: { ...first.studyReference, page: 101 } });
    const result = buildTopicBankPlan({
      officialExams: [
        { examId: "agents-rurals-01-20-model-a", questions: [first] },
        { examId: "agents-rurals-04-22-model-a", questions: [second] },
      ],
      existingTopics: new Map([["tema-especific-2", topic()]]),
    });

    const questions = result.topicUpdates.get("tema-especific-2").questions;
    assert.equal(questions.length, 1);
    assert.equal(result.report.totals.duplicates, 1);
    assert.deepEqual(questions[0].provenance, [
      { examId: "agents-rurals-01-20-model-a", questionId: 1 },
      { examId: "agents-rurals-04-22-model-a", questionId: 9 },
    ]);
    assert.equal(canonicalQuestionFingerprint(first), canonicalQuestionFingerprint(second));
  });

  it("valida el resultado aplicado sin duplicar procedencias oficiales", async () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const topicDir = join(root, "content-source/data/topics");
    const topicFiles = (await readdir(topicDir)).filter((file) => /^tema-(general|especific)-\d+\.json$/u.test(file));
    const topics = await Promise.all(topicFiles.map(async (file) => JSON.parse(await readFile(join(topicDir, file), "utf8"))));
    const questions = topics.flatMap((item) => item.questions);
    const provenance = questions.flatMap((item) => item.provenance ?? []);
    const keys = provenance.map(({ examId, questionId }) => `${examId}:${questionId}`);
    assert.equal(provenance.length, 240);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(questions.filter((item) => Array.isArray(item.topicReferences) && item.topicReferences.length > 0).length, 240);
    assert.equal(questions.flatMap((item) => item.topicReferences ?? []).length, 240);

    const report = JSON.parse(await readFile(join(root, "content-source/references/topic-bank-update-report.json"), "utf8"));
    assert.deepEqual(report.totals, {
      sourceQuestions: 240,
      classified: 240,
      excluded: 0,
      duplicates: 1,
      added: 239,
    });
    assert.equal(JSON.parse(await readFile(join(root, "content-source/references/topic-bank-pending.json"), "utf8")).pending.length, 0);
  });
});
