#!/usr/bin/env node
/**
 * Importa el catálogo y los ficheros del esquema JSON legado a Supabase.
 *
 * Uso:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/import-exam-content.mjs [--source content-source] [--version v1]
 *
 * La clave service_role solo se lee del entorno. El script crea el bucket privado,
 * sube los bytes sin transformarlos y guarda únicamente rutas/checksums en
 * `exam_versions`; nunca copia preguntas al bundle Angular.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateCatalogItem,
  validateExamConfig,
} from "./exam-content-validation.mjs";
import {
  verifyStudyReferenceReport,
  verifyStudyReferences,
} from "./study-reference-validation.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const BUCKET = "exam-content";
export const GUIDE_SOURCE = "documents/guia-estudi-agentrural.pdf";
export const GUIDE_STORAGE_PATH = "guides/guia-estudi-agentrural.pdf";
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function parseArgs(argv) {
  const args = { source: join(ROOT, "content-source"), version: "v1" };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--source") args.source = resolve(argv[++index]);
    else if (value === "--version") args.version = argv[++index];
    else if (value === "--dry-run") args.dryRun = true;
    else throw new Error(`Argumento desconocido: ${value}`);
  }
  return args;
}

export function safeSourcePath(sourceRoot, relativePath) {
  if (!relativePath || isAbsolute(relativePath)) {
    throw new Error(`Ruta de contenido inválida: ${relativePath ?? "<vacía>"}`);
  }
  const candidate = resolve(sourceRoot, relativePath);
  const root = resolve(sourceRoot) + "/";
  if (!candidate.startsWith(root))
    throw new Error(`Ruta fuera del origen: ${relativePath}`);
  return candidate;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

export async function filePayload(path) {
  const bytes = await readFile(path);
  return {
    bytes,
    checksum: createHash("sha256").update(bytes).digest("hex"),
  };
}

export function assertSharedPdfItem(item) {
  const id = item?.id ?? "<vacío>";
  if (item?.sharedPdf !== undefined && typeof item.sharedPdf !== "boolean") {
    throw new Error(`${id}: sharedPdf debe ser booleano`);
  }
  if (item?.sharedPdf === true) {
    if (!item.pdfFile) {
      throw new Error(`${id}: sharedPdf requiere pdfFile`);
    }
    if (item.pdfFile !== GUIDE_SOURCE) {
      throw new Error(
        `${id}: sharedPdf solo es válido para ${GUIDE_SOURCE}; recibido ${item.pdfFile}`,
      );
    }
    return true;
  }
  if (item?.pdfFile === GUIDE_SOURCE) {
    throw new Error(
      `${id}: la guía compartida ${GUIDE_SOURCE} debe declarar sharedPdf: true`,
    );
  }
  return false;
}

export async function request(url, options = {}, fetchImpl = fetch) {
  const response = await fetchImpl(url, options);
  const body = await response.text();
  if (!response.ok)
    throw new Error(
      `${options.method ?? "GET"} ${url}: ${response.status} ${body}`,
    );
  return body ? JSON.parse(body) : null;
}

export async function download(url, serviceRole, path, fetchImpl = fetch) {
  const response = await fetchImpl(
    `${url}/storage/v1/object/${BUCKET}/${path}`,
    {
      headers: apiHeaders(serviceRole),
    },
  );
  if (!response.ok) {
    throw new Error(`GET ${path}: ${response.status} ${await response.text()}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export function apiHeaders(serviceRole, extra = {}) {
  return {
    Authorization: `Bearer ${serviceRole}`,
    apikey: serviceRole,
    ...extra,
  };
}

export async function ensureBucket(
  url,
  serviceRole,
  dryRun,
  fetchImpl = fetch,
) {
  if (dryRun) return;
  try {
    await request(
      `${url}/storage/v1/bucket`,
      {
        method: "POST",
        headers: {
          ...apiHeaders(serviceRole),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
      },
      fetchImpl,
    );
  } catch (error) {
    if (!String(error.message).includes("409")) throw error;
    const existing = await request(
      `${url}/storage/v1/bucket/${BUCKET}`,
      {
        headers: apiHeaders(serviceRole),
      },
      fetchImpl,
    );
    if (existing?.public === true) {
      await request(
        `${url}/storage/v1/bucket/${BUCKET}`,
        {
          method: "PUT",
          headers: {
            ...apiHeaders(serviceRole),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ public: false }),
        },
        fetchImpl,
      );
    }
  }
}

async function upload(url, serviceRole, path, payload, contentType, dryRun) {
  if (dryRun) return;
  await request(`${url}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: {
      ...apiHeaders(serviceRole),
      "Content-Type": contentType,
      "x-upsert": "true",
    },
    body: payload.bytes,
  });
  const uploaded = await download(url, serviceRole, path);
  const uploadedChecksum = createHash("sha256").update(uploaded).digest("hex");
  if (uploadedChecksum !== payload.checksum) {
    throw new Error(
      `Checksum distinto tras subir ${path}: esperado ${payload.checksum}, recibido ${uploadedChecksum}`,
    );
  }
}

async function upsert(url, serviceRole, table, rows, dryRun) {
  if (dryRun || rows.length === 0) return;
  await request(`${url}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      ...apiHeaders(serviceRole),
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(rows),
  });
}

async function clearCurrentVersion(url, serviceRole, examId, dryRun) {
  if (dryRun) return;
  await request(
    `${url}/rest/v1/exam_versions?exam_id=eq.${encodeURIComponent(examId)}&is_current=eq.true`,
    {
      method: "PATCH",
      headers: {
        ...apiHeaders(serviceRole),
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ is_current: false }),
    },
  );
}

export async function buildImportPlan({ sourceRoot, version = "v1" }) {
  if (!version || !/^[A-Za-z0-9._-]+$/.test(version))
    throw new Error("Versión inválida");

  const catalog = await readJson(join(sourceRoot, "data/exam-catalog.json"));
  if (!Array.isArray(catalog) || catalog.length === 0)
    throw new Error("Catálogo vacío o inválido");
  const guide = await filePayload(safeSourcePath(sourceRoot, GUIDE_SOURCE));
  const entries = [];
  const ids = new Set();

  for (const item of catalog) {
    if (!item || typeof item.id !== "string" || ids.has(item.id)) {
      throw new Error(
        `Identificador de catálogo duplicado o inválido: ${item?.id ?? "<vacío>"}`,
      );
    }
    if (!ID_PATTERN.test(item.id)) {
      throw new Error(`Identificador de catálogo inválido: ${item.id}`);
    }
    ids.add(item.id);
    const sharedPdf = assertSharedPdfItem(item);
    const exam = await validateCatalogItem(item, sourceRoot);
    validateExamConfig(exam, item);
    // Legacy topic files use accented ids. The catalog id is the stable route and
    // database key; all question data and references are kept unchanged.
    const importedExam = { ...exam, examId: item.id };
    const content = Buffer.from(`${JSON.stringify(importedExam)}\n`, "utf8");
    const contentPayload = {
      bytes: content,
      checksum: createHash("sha256").update(content).digest("hex"),
    };
    const contentPath = `exams/${item.id}/${version}.json`;

    let pdf = null;
    let pdfPath = null;
    let pdfChecksum = null;
    if (item.pdfFile) {
      if (sharedPdf) {
        // The shared guide is uploaded once to GUIDE_STORAGE_PATH. Reusing its
        // payload avoids per-topic copies in Storage.
        pdfPath = GUIDE_STORAGE_PATH;
        pdfChecksum = guide.checksum;
      } else {
        pdf = await filePayload(safeSourcePath(sourceRoot, item.pdfFile));
        pdfPath = `pdf/${item.id}/${basename(item.pdfFile)}`;
        pdfChecksum = pdf.checksum;
      }
    }

    let correctionPdf = null;
    let correctionPdfPath = null;
    let correctionPdfChecksum = null;
    if (item.correctionPdfFile) {
      correctionPdf = await filePayload(
        safeSourcePath(sourceRoot, item.correctionPdfFile),
      );
      correctionPdfPath = `corrections/${item.id}/${basename(item.correctionPdfFile)}`;
      correctionPdfChecksum = correctionPdf.checksum;
    }

    entries.push({
      item,
      exam,
      contentPayload,
      contentPath,
      pdf,
      pdfPath,
      pdfChecksum,
      sharedPdf,
      correctionPdf,
      correctionPdfPath,
      correctionPdfChecksum,
    });
  }

  const catalogRows = entries.map(({ item }) => ({
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    category: item.category,
    question_count: item.questionCount,
    duration_minutes: item.durationMinutes,
    available: item.available,
  }));
  const versionRows = entries.map(
    ({ item, contentPayload, contentPath, pdfPath }) => ({
      exam_id: item.id,
      version,
      content_path: contentPath,
      pdf_path: pdfPath,
      checksum: contentPayload.checksum,
      is_current: true,
    }),
  );
  const imported = entries.map(
    ({
      item,
      exam,
      contentPayload,
      pdfChecksum,
      sharedPdf,
      correctionPdfChecksum,
    }) => ({
      id: item.id,
      questions: exam.questions.length,
      contentChecksum: contentPayload.checksum,
      pdfChecksum,
      sharedPdf: sharedPdf === true,
      correctionPdfChecksum,
      studyPdfChecksum: guide.checksum,
    }),
  );

  return { guide, entries, catalogRows, versionRows, imported, version };
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  await verifyStudyReferences({ sourceRoot: args.source });
  await verifyStudyReferenceReport({ sourceRoot: args.source });
  const supabaseUrl = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl && !args.dryRun) throw new Error("Falta SUPABASE_URL");
  if (!serviceRole && !args.dryRun)
    throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY");

  const plan = await buildImportPlan({
    sourceRoot: args.source,
    version: args.version,
  });

  await ensureBucket(supabaseUrl, serviceRole, args.dryRun);
  await upload(
    supabaseUrl,
    serviceRole,
    GUIDE_STORAGE_PATH,
    plan.guide,
    "application/pdf",
    args.dryRun,
  );
  for (const entry of plan.entries) {
    await upload(
      supabaseUrl,
      serviceRole,
      entry.contentPath,
      entry.contentPayload,
      "application/json",
      args.dryRun,
    );
    if (entry.pdf && entry.pdfPath) {
      await upload(
        supabaseUrl,
        serviceRole,
        entry.pdfPath,
        entry.pdf,
        "application/pdf",
        args.dryRun,
      );
    }
    if (entry.correctionPdf && entry.correctionPdfPath) {
      await upload(
        supabaseUrl,
        serviceRole,
        entry.correctionPdfPath,
        entry.correctionPdf,
        "application/pdf",
        args.dryRun,
      );
    }
  }

  // The catalog row must exist before exam_versions because of its foreign key.
  await upsert(
    supabaseUrl,
    serviceRole,
    "exam_catalog",
    plan.catalogRows,
    args.dryRun,
  );
  for (const entry of plan.entries) {
    await clearCurrentVersion(
      supabaseUrl,
      serviceRole,
      entry.item.id,
      args.dryRun,
    );
  }
  await upsert(
    supabaseUrl,
    serviceRole,
    "exam_versions",
    plan.versionRows,
    args.dryRun,
  );

  console.log(
    JSON.stringify(
      {
        dryRun: Boolean(args.dryRun),
        bucket: BUCKET,
        guide: { path: GUIDE_STORAGE_PATH, checksum: plan.guide.checksum },
        version: plan.version,
        imported: plan.imported,
      },
      null,
      2,
    ),
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
