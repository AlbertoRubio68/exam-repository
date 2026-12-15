import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseCorrections,
  parseQuestions,
  toExam,
  validateExam,
} from "./official-exam-extraction.mjs";

describe("official exam extraction", () => {
  it("extrae preguntas, página y cuatro opciones de cada página", () => {
    const result = parseQuestions({
      pages: [
        {
          page: 7,
          text: "7/25\n\n1. Enunciado\n\na) Primera opción\n\ncontinúa\n\nb) Segunda\n\nc) Tercera\n\nd) Cuarta",
        },
      ],
    });

    assert.deepEqual(result, [
      {
        id: 1,
        page: 7,
        question: "Enunciado",
        options: ["Primera opción continúa", "Segunda", "Tercera", "Cuarta"],
      },
    ]);
  });

  it("no confunde encabezados con líneas del enunciado", () => {
    const result = parseQuestions({
      pages: [
        {
          page: 9,
          text: "Generalitat de Catalunya\nDepartament d’Agricultura,\n9/25\n\n22. D’acord amb les despeses de la\nGeneralitat de Catalunya i del Departament d’Agricultura, la resposta és:\n\na) Primera\nb) Segona\nc) Tercera\nd) Quarta",
        },
      ],
    });

    assert.equal(
      result[0].question,
      "D’acord amb les despeses de la Generalitat de Catalunya i del Departament d’Agricultura, la resposta és:",
    );
  });

  it("lee la primera columna Model A y conserva anulaciones", () => {
    const answers = parseCorrections({
      pages: [
        {
          page: 2,
          text: "1 c 1 d\n2 d 2 a\n3 b 3 c",
        },
        {
          page: 3,
          text: "49 c) Anul·lada, substituïda per la reserva 1",
        },
      ],
    });

    assert.deepEqual(answers, new Map([
      [1, { letter: "C", annulled: false, page: 2 }],
      [2, { letter: "D", annulled: false, page: 2 }],
      [3, { letter: "B", annulled: false, page: 2 }],
      [49, { letter: "C", annulled: true, page: 3 }],
    ]));
  });

  it("no publica un anchor cuando la referencia está bloqueada", () => {
    const exam = toExam({
      examId: "exam-1",
      title: "Examen",
      pdfUrl: "documents/exam-1.pdf",
      questions: [{ id: 1, page: 3, question: "Q", options: ["A", "B", "C", "D"] }],
      answers: new Map([[1, { letter: "A", annulled: false, page: 2 }]]),
      references: new Map([[
        1,
        {
          id: 1,
          status: "unmapped",
          page: 316,
          label: "Guía · página 316",
          anchor: "anchor no localizado",
          reason: "Revisión editorial pendiente",
        },
      ]]),
    });

    assert.deepEqual(exam.questions[0].studyReference, {
      status: "unmapped",
      page: 0,
      label: "No mapeada · revisión editorial pendiente",
      reason: "Revisión editorial pendiente",
    });
  });

  it("rechaza conteo, opciones y respuesta fuera de rango", () => {
    assert.throws(
      () => validateExam({
        questions: [{ id: 1, page: 3, question: "Q", options: ["A"] }],
        answers: new Map([[1, { letter: "E", annulled: false, page: 2 }]]),
        expectedQuestionCount: 80,
      }),
      /80 preguntas|opciones|respuesta inválida/,
    );
  });

  it("rechaza preguntas duplicadas y referencias ausentes", () => {
    assert.throws(
      () => validateExam({
        questions: [
          { id: 1, page: 3, question: "Q", options: ["A", "B", "C", "D"] },
          { id: 1, page: 4, question: "Q2", options: ["A", "B", "C", "D"] },
        ],
        answers: new Map([[1, { letter: "A", annulled: false, page: 2 }]]),
        expectedQuestionCount: 2,
        references: new Map(),
      }),
      /duplicad|referencia/i,
    );
  });
});
