import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateCatalogItem, validateExamConfig } from "./exam-content-validation.mjs";

function item(overrides = {}) {
  return {
    id: "exam-1",
    dataFile: "data/exam-1.json",
    pdfFile: "documents/exam-1.pdf",
    correctionPdfFile: "documents/exam-1-key.pdf",
    questionCount: 1,
    ...overrides,
  };
}

function exam(overrides = {}) {
  return {
    examId: "exam-1",
    questions: [
      {
        id: 1,
        question: "Pregunta",
        options: ["A", "B", "C", "D"],
        correctAnswer: 0,
        pdfReference: { page: 1, label: "p. 1" },
        studyReference: { page: 1, label: "Guía", anchor: "texto literal" },
        explanation: "Plantilla oficial",
      },
    ],
    ...overrides,
  };
}

describe("exam content validation", () => {
  it("detecta un PDF fuente ausente", async () => {
    const root = await mkdtemp(join(tmpdir(), "exam-content-validation-"));
    try {
      await mkdir(join(root, "data"), { recursive: true });
      await writeFile(join(root, "data/exam-1.json"), "{}");
      await assert.rejects(
        validateCatalogItem(item(), root),
        /PDF.*ausente|no existe/i,
      );
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it("detecta IDs duplicados, respuestas inválidas y referencias ausentes", () => {
    assert.throws(
      () => validateExamConfig(exam({ questions: [
        exam().questions[0],
        { ...exam().questions[0], id: 1, correctAnswer: 4, studyReference: undefined },
      ] }), item({ questionCount: 2 })),
      /duplicad|respuesta inválida|referencia ausente/i,
    );
  });

  it("acepta un examen completo con respuesta nula anulada", () => {
    assert.doesNotThrow(() => validateExamConfig(exam({
      questions: [{ ...exam().questions[0], correctAnswer: null, annulled: true }],
    }), item()));
  });
});
