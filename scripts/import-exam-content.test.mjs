import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  verifyStudyReferenceReport,
  verifyStudyReferences,
} from "./study-reference-validation.mjs";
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
          ["scripts/import-exam-content.mjs", "--source", sourceRoot, "--dry-run"],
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

  it("acepta la fuente versionada corregida y ejecuta el importador en dry-run", async () => {
    const report = await verifyStudyReferenceReport();
    assert.deepEqual(report.summary, { total: 240, verified: 141, unmapped: 99 });

    const ambiguous = report.entries.find(
      (entry) => entry.examId === "agents-rurals-01-20-model-a" && entry.questionId === 71,
    );
    assert.equal(ambiguous?.status, "unmapped");
    assert.equal(ambiguous?.publishedAsTraceable, false);
    assert.match(ambiguous?.reason ?? "", /ambigüedad/i);

    const env = { ...process.env };
    delete env.SUPABASE_URL;
    delete env.SUPABASE_SERVICE_ROLE_KEY;
    const result = await execFileAsync(
      process.execPath,
      ["scripts/import-exam-content.mjs", "--source", SOURCE, "--dry-run"],
      { cwd: ROOT, env },
    );
    assert.match(result.stdout, /"dryRun": true/);
  });

  it("bloquea un fixture negativo explícito sin exigir que falle la fuente corregida", async () => {
    const temporaryDirectory = await mkdtemp(join(ROOT, ".tmp-import-recalculation-"));
    const sourceRoot = join(temporaryDirectory, "content-source");
    const reportPath = join(
      sourceRoot,
      "references/strict-study-reference-report.json",
    );
    try {
      await cp(SOURCE, sourceRoot, { recursive: true });
      const examId = "agents-rurals-01-20-model-a";
      const referencesPath = join(sourceRoot, `references/${examId}-study-references.json`);
      const references = JSON.parse(await readFile(referencesPath, "utf8"));
      const examPath = join(sourceRoot, `data/official/${examId}.json`);
      const exam = JSON.parse(await readFile(examPath, "utf8"));
      const targetQuestion = exam.questions.find(
        (question) => question.studyReference?.status === "verified",
      );
      assert.ok(targetQuestion, "el fixture corregido debe contener una referencia verified");
      const invalidAnchor = "anchor ausente del fixture negativo";
      await writeFile(
        referencesPath,
        `${JSON.stringify(
          references.map((reference) =>
            reference.id === targetQuestion.id
              ? { ...reference, anchor: invalidAnchor }
              : reference,
          ),
          null,
          2,
        )}\n`,
        "utf8",
      );
      await writeFile(
        examPath,
        `${JSON.stringify(
          {
            ...exam,
            questions: exam.questions.map((question) =>
              question.id === targetQuestion.id
                ? {
                    ...question,
                    studyReference: {
                      ...question.studyReference,
                      anchor: invalidAnchor,
                    },
                  }
                : question,
            ),
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
      await assert.rejects(
        verifyStudyReferences({ sourceRoot, reportPath }),
        /Validación de studyReference fallida \(1 errores; 100 unmapped\)/,
      );
      const report = JSON.parse(await readFile(reportPath, "utf8"));
      assert.deepEqual(report.summary, { total: 240, verified: 140, unmapped: 100 });
      assert.equal(report.errors.length, 1);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });
});
