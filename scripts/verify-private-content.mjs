#!/usr/bin/env node
/**
 * Verifica que el build de Angular no contiene el contenido privado de los exámenes.
 *
 * Uso desde `exam-app/`:
 *   node ../scripts/verify-private-content.mjs dist/exam-app/browser
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyStudyReferences } from "./study-reference-validation.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SOURCE_ROOT = join(ROOT, "content-source");
const MIN_MATCH_LENGTH = 24;

export function resolveStudyReferenceSource(environment = process.env) {
  return environment.STUDY_REFERENCE_SOURCE_ROOT || DEFAULT_SOURCE_ROOT;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function sourcePath(sourceRoot, relativePath) {
  if (typeof relativePath !== "string" || isAbsolute(relativePath)) {
    throw new Error(`Ruta de contenido inválida: ${relativePath ?? "<vacía>"}`);
  }
  const root = resolve(sourceRoot);
  const candidate = resolve(root, relativePath);
  const pathFromRoot = relative(root, candidate);
  if (pathFromRoot.startsWith("..") || isAbsolute(pathFromRoot)) {
    throw new Error(`Ruta de contenido fuera del origen: ${relativePath}`);
  }
  return candidate;
}

function collectPrivateStrings(exam) {
  const values = [];
  for (const question of exam.questions ?? []) {
    if (typeof question.question === "string") values.push(question.question);
    if (typeof question.explanation === "string")
      values.push(question.explanation);
    if (Array.isArray(question.options)) {
      values.push(
        ...question.options.filter((option) => typeof option === "string"),
      );
    }
    if (typeof question.studyReference?.anchor === "string") {
      values.push(question.studyReference.anchor);
    }
  }
  return values.filter((value) => value.length >= MIN_MATCH_LENGTH);
}

async function loadPrivateStrings(sourceRoot) {
  const catalog = await readJson(join(sourceRoot, "data/exam-catalog.json"));
  if (!Array.isArray(catalog))
    throw new Error("El catálogo de contenido no es un array");

  const values = [];
  for (const item of catalog) {
    const exam = await readJson(sourcePath(sourceRoot, item.dataFile));
    values.push(...collectPrivateStrings(exam));
  }
  return [...new Set(values)];
}

async function bundleFiles(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) files.push(...(await bundleFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function assertNoPublicContentDirectories(bundleRoot) {
  for (const directory of ["data", "documents"]) {
    try {
      const details = await stat(join(bundleRoot, directory));
      if (details.isDirectory()) {
        throw new Error(
          `El build contiene el directorio público ${directory}/`,
        );
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
}

export async function verifyBundle({
  bundleRoot,
  sourceRoot = DEFAULT_SOURCE_ROOT,
}) {
  const outputRoot = resolve(bundleRoot);
  await assertNoPublicContentDirectories(outputRoot);
  const privateStrings = await loadPrivateStrings(resolve(sourceRoot));
  const files = await bundleFiles(outputRoot);

  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const privateString of privateStrings) {
      if (contents.includes(privateString)) {
        throw new Error(
          `El build contiene contenido privado en ${file}: ${privateString}`,
        );
      }
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const bundleRoot = process.argv[2];
  if (!bundleRoot) {
    console.error(
      "Uso: node scripts/verify-private-content.mjs <directorio-del-build>",
    );
    process.exitCode = 1;
  } else {
    try {
      const sourceRoot = resolveStudyReferenceSource();
      await verifyBundle({ bundleRoot, sourceRoot });
      const studyReferences = await verifyStudyReferences({ sourceRoot });
      console.log(
        `OK: ${studyReferences.summary.verified} referencias verificadas y ${studyReferences.summary.unmapped} bloqueadas`,
      );
      console.log(
        `OK: el build no contiene preguntas ni respuestas completas (${resolve(bundleRoot)})`,
      );
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  }
}
