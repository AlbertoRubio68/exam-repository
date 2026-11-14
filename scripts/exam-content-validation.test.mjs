import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
    pdfUrl: "documents/exam-1.pdf",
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

  it("acepta una pregunta explícitamente bloqueada sin referencia trazable", () => {
    assert.doesNotThrow(() => validateExamConfig(exam({
      questions: [{
        ...exam().questions[0],
        studyReference: {
          status: "unmapped",
          page: 0,
          label: "No mapeada",
          reason: "Anchor no localizado en la página declarada",
        },
      }],
    }), item()));
  });

  it("rechaza una pregunta bloqueada que conserve un anchor publicable", () => {
    assert.throws(() => validateExamConfig(exam({
      questions: [{
        ...exam().questions[0],
        studyReference: {
          status: "unmapped",
          page: 0,
          label: "No mapeada",
          anchor: "texto que no debe publicarse",
          reason: "Anchor no localizado",
        },
      }],
    }), item()), /bloqueada.*anchor|anchor.*bloqueada/i);
  });

  it("acepta un examen completo con respuesta nula anulada", () => {
    assert.doesNotThrow(() => validateExamConfig(exam({
      questions: [{ ...exam().questions[0], correctAnswer: null, annulled: true }],
    }), item()));
  });

  it("rechaza pdfUrl que no use la ruta relativa canónica", () => {
    assert.throws(
      () => validateExamConfig(exam({ pdfUrl: "content-source/documents/exam-1.pdf" }), item()),
      /pdfUrl.*canónica/i,
    );
  });

  it("valida estructuralmente los tres JSON Model A desde el catálogo", async () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const sourceRoot = join(root, "content-source");
    const catalog = JSON.parse(
      await readFile(join(sourceRoot, "data/exam-catalog.json"), "utf8"),
    );
    const officialIds = new Set([
      "agents-rurals-01-20-model-a",
      "agents-rurals-04-22-model-a",
      "agents-rurals-01-24-model-a",
    ]);
    const official = catalog.filter((item) => officialIds.has(item.id));

    assert.deepEqual(official.map((item) => item.questionCount), [80, 80, 80]);
    for (const item of official) {
      const exam = await validateCatalogItem(item, sourceRoot);
      assert.doesNotThrow(() => validateExamConfig(exam, item));
    }
  });

  it("preserva las unidades oficiales y las rutas canónicas de los tres Model A", async () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const files = [
      "agents-rurals-01-20-model-a.json",
      "agents-rurals-04-22-model-a.json",
      "agents-rurals-01-24-model-a.json",
    ];
    const exams = await Promise.all(files.map(async (file) =>
      JSON.parse(await readFile(join(root, "content-source/data/official", file), "utf8"))));
    const exam0120 = exams[0];
    const exam0422 = exams[1];

    assert.deepEqual(exam0120.questions[45].options, [
      "Les instalꞏlacions permanents d’aparcaments de vehicles en superfície.",
      "La construcció de petites edificacions destinades a usos agrícoles, de 40 m² de superfície màxima, de manera excepcional.",
      "Les granges d’animals que s’han d’incloure en el Registre d’Explotacions Ramaderes.",
      "Les acampades, les zones destinades a l’allotjament en els càmpings i els edificis d’usos vinculats.",
    ]);
    assert.equal(
      exam0120.questions[66].options[0],
      "Té efectes estimatoris per a les rompudes en superfícies majors de 1.000 m² en zones incloses en la xarxa Natura 2000.",
    );
    assert.equal(
      exam0120.questions[66].options[2],
      "Té efectes estimatoris per a les rompudes de fins a 1.000 m² en zones no incloses en la xarxa Natura 2000.",
    );
    assert.equal(
      exam0120.questions[66].options[3],
      "Té efectes estimatoris per a les rompudes de fins a 1.000 m² en zones incloses en la xarxa Natura 2000.",
    );
    assert.equal(
      exam0422.questions[59].question,
      "Catalunya té una extensió de 32.108 km² i, físicament, està delimitada:",
    );
    assert.equal(
      exams.flatMap((current) => current.questions)
        .filter((question) => question.studyReference?.needsReview === true).length,
      6,
    );
    assert.deepEqual(
      exams.map((current) => current.pdfUrl),
      files.map((file) => `documents/official/${file.replace(/\.json$/, "-questionari.pdf")}`),
    );
  });
});
