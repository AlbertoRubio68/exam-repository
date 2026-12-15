import {
  assertEquals,
  assertFalse,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createSignedUrl, publicContent, studyPath } from "./exam-content.ts";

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

Deno.test(
  "createSignedUrl acepta la ruta compartida privada de la guía",
  async () => {
    const calls: unknown[] = [];
    const admin = {
      storage: {
        from(bucket: string) {
          calls.push({ bucket });
          return {
            createSignedUrl(path: string, expiresIn: number) {
              calls.push({ path, expiresIn });
              return Promise.resolve({
                data: { signedUrl: `https://signed.example/${path}` },
                error: null,
              });
            },
          };
        },
      },
    };
    const url = await createSignedUrl(
      admin as unknown as Parameters<typeof createSignedUrl>[0],
      "guides/guia-estudi-agentrural.pdf",
      3600,
    );
    assertEquals(url, "https://signed.example/guides/guia-estudi-agentrural.pdf");
    assertEquals(calls, [
      { bucket: "exam-content" },
      { path: "guides/guia-estudi-agentrural.pdf", expiresIn: 3600 },
    ]);
  },
);
