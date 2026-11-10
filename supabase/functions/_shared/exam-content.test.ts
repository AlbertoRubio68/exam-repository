import {
  assertEquals,
  assertFalse,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { publicContent, studyPath } from "./exam-content.ts";

Deno.test(
  "publicContent omite la clave de respuestas y las explicaciones",
  () => {
    const result = publicContent(
      {
        title: "Examen",
        questions: [
          {
            id: 1,
            question: "Pregunta",
            options: ["A", "B"],
            correctAnswer: 1,
            explanation: "Solo para la corrección",
            pdfReference: { page: 3, label: "p. 3" },
            studyReference: { page: 210, label: "Guía" },
          },
        ],
      },
      "exam-1",
      "Título",
      "",
      "",
    ) as {
      questions: Array<Record<string, unknown>>;
    };

    assertFalse("correctAnswer" in result.questions[0]);
    assertFalse("explanation" in result.questions[0]);
    assertEquals(result.questions[0].options, ["A", "B"]);
  },
);

Deno.test(
  "studyPath usa el documento configurado o la guía privada por defecto",
  () => {
    assertEquals(
      studyPath({ studyPdfPath: "guides/custom.pdf" }, null),
      "guides/custom.pdf",
    );
    assertEquals(
      studyPath({ questions: [] }, null),
      "guides/guia-estudi-agentrural.pdf",
    );
    assertEquals(
      studyPath({ questions: [] }, "pdf/exam-1.pdf"),
      "pdf/exam-1.pdf",
    );
  },
);
