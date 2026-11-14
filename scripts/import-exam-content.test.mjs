import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyStudyReferences } from "./study-reference-validation.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const execFileAsync = promisify(execFile);
const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SOURCE = join(ROOT, "content-source");

async function replaceJson(path, update) {
  const value = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, `${JSON.stringify(update(value), null, 2)}\n`, "utf8");
}

describe("import gate studyReference", () => {
  it("rechaza un informe manipulado con anchor ausente antes de contactar Supabase", async () => {
    const temporaryDirectory = await mkdtemp(join(ROOT, ".tmp-import-gate-"));
    const sourceRoot = join(temporaryDirectory, "content-source");
    try {
      await cp(SOURCE, sourceRoot, { recursive: true });
      const reportPath = join(
        sourceRoot,
        "references/official-exams-study-reference-report.json",
      );
      const report = JSON.parse(await readFile(reportPath, "utf8"));
      const target = report.entries.find((entry) => entry.status === "verified");
      assert.ok(target, "el fixture debe contener una referencia verified");
      const manipulatedAnchor = "anchor declarado pero ausente en la guía";
      target.anchor = manipulatedAnchor;
      target.anchorPresent = true;
      target.publishedAsTraceable = true;
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

      const referencesPath = join(
        sourceRoot,
        `references/${target.examId}-study-references.json`,
      );
      await replaceJson(referencesPath, (references) =>
        references.map((reference) =>
          reference.id === target.questionId
            ? { ...reference, anchor: manipulatedAnchor }
            : reference,
        ),
      );
      const dataPath = join(
        sourceRoot,
        `data/official/${target.examId}.json`,
      );
      await replaceJson(dataPath, (exam) => ({
        ...exam,
        questions: exam.questions.map((question) =>
          question.id === target.questionId
            ? {
                ...question,
                studyReference: {
                  ...question.studyReference,
                  anchor: manipulatedAnchor,
                },
              }
            : question,
        ),
      }));

      await assert.rejects(
        execFileAsync(
          process.execPath,
          ["scripts/import-exam-content.mjs", "--source", sourceRoot],
          {
            cwd: ROOT,
            env: {
              ...process.env,
              SUPABASE_URL: "http://127.0.0.1:1",
              SUPABASE_SERVICE_ROLE_KEY: "test-only-not-a-secret",
            },
          },
        ),
        (error) => {
          const output = `${error.stdout ?? ""}\n${error.stderr ?? ""}`;
          assert.match(output, /anchor ausente/i);
          assert.doesNotMatch(output, /ECONNREFUSED|fetch failed|127\.0\.0\.1/i);
          return true;
        },
      );
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("mantiene el control positivo de 240 referencias, 142 verificadas y 98 bloqueadas", async () => {
    const report = await verifyStudyReferences();
    assert.deepEqual(report.summary, { total: 240, verified: 142, unmapped: 98 });
    assert.equal(report.entries.filter((entry) => entry.status === "unmapped").length, 98);
  });
});
