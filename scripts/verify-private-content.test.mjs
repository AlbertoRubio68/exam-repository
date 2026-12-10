import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { verifyBundle, resolveStudyReferenceSource } from "./verify-private-content.mjs";

const temporaryDirectories = [];

async function fixtureBundle(bundleText) {
  const root = await mkdtemp(join(tmpdir(), "exam-private-content-"));
  temporaryDirectories.push(root);
  const sourceRoot = join(root, "content-source");
  const bundleRoot = join(root, "dist");
  await mkdir(join(sourceRoot, "data"), { recursive: true });
  await mkdir(bundleRoot, { recursive: true });
  await writeFile(
    join(sourceRoot, "data/exam-catalog.json"),
    JSON.stringify([
      {
        id: "exam-1",
        dataFile: "data/exam-1.json",
      },
    ]),
  );
  await writeFile(
    join(sourceRoot, "data/exam-1.json"),
    JSON.stringify({
      questions: [
        {
          question:
            "Una pregunta privada suficientemente larga para detectar una fuga.",
          options: [
            "Una respuesta privada suficientemente larga para detectar una fuga.",
          ],
          explanation:
            "Una explicación privada suficientemente larga para detectar una fuga.",
        },
      ],
    }),
  );
  await writeFile(join(bundleRoot, "main.js"), bundleText);
  return { sourceRoot, bundleRoot };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true })),
  );
});

describe("verify-private-content", () => {
  it("permite seleccionar una fuente privada local sin cambiar el valor predeterminado", () => {
    assert.equal(
      resolveStudyReferenceSource({ STUDY_REFERENCE_SOURCE_ROOT: "/private/source" }),
      "/private/source",
    );
    assert.equal(resolveStudyReferenceSource({}), resolveStudyReferenceSource());
  });

  it("acepta un bundle que no contiene preguntas ni respuestas completas", async () => {
    const fixture = await fixtureBundle('const app = "contenido remoto";');

    await assert.doesNotReject(verifyBundle(fixture));
  });

  it("rechaza un bundle que contiene una pregunta privada completa", async () => {
    const fixture = await fixtureBundle(
      'const leaked = "Una pregunta privada suficientemente larga para detectar una fuga.";',
    );

    await assert.rejects(verifyBundle(fixture), /pregunta privada/);
  });
});
