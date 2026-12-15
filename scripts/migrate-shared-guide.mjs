#!/usr/bin/env node
/**
 * Migración local (sin aplicación automática) para eliminar las copias por tema
 * de la guía compartida en Supabase Storage.
 *
 * Fases deliberadamente separadas:
 *   1. dry-run (por defecto): solo lectura; valida bucket privado, hash de la
 *      guía compartida y de cada objeto candidato, y muestra contajes y cambios.
 *   2. --apply --manifest <ruta>: actualiza primero exam_versions.pdf_path a la
 *      ruta compartida y verifica que no quede ninguna referencia a los objetos
 *      candidatos. No borra objetos.
 *   3. --apply --delete-objects --manifest <ruta>: hace lo anterior y, solo si
 *      la verificación posterior da cero referencias y los hashes coinciden,
 *      elimina los objetos candidatos.
 *   4. --rollback --manifest <ruta>: vuelve a comprobar/restaurar los objetos
 *      candidatos desde la guía versionada (mismo SHA-256) y revierte las
 *      referencias de exam_versions.
 *
 * Uso:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migrate-shared-guide.mjs [--source content-source]
 *   ... --apply --manifest /ruta/privada/manifest.json [--delete-objects]
 *   ... --rollback --manifest /ruta/privada/manifest.json
 *
 * La clave service_role solo se lee del entorno y nunca se imprime ni se guarda.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUCKET,
  GUIDE_SOURCE,
  GUIDE_STORAGE_PATH,
  apiHeaders,
  assertSharedPdfItem,
  filePayload,
  request,
  safeSourcePath,
} from "./import-exam-content.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GUIDE_BASENAME = basename(GUIDE_SOURCE);
const DUPLICATE_GUIDE_PATH = new RegExp(
  `^pdf/[A-Za-z0-9][A-Za-z0-9._-]*/${GUIDE_BASENAME.replace(/\./g, "\\.")}$`,
);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function normalizedUrl(value) {
  return String(value ?? "").replace(/\/$/, "");
}

export function parseMigrationArgs(argv) {
  const args = {
    source: join(ROOT, "content-source"),
    manifest: null,
    apply: false,
    deleteObjects: false,
    rollback: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--source") args.source = resolve(argv[++index]);
    else if (value === "--manifest") args.manifest = resolve(argv[++index]);
    else if (value === "--apply") args.apply = true;
    else if (value === "--delete-objects") args.deleteObjects = true;
    else if (value === "--rollback") args.rollback = true;
    else if (value === "--dry-run") continue;
    else throw new Error(`Argumento desconocido: ${value}`);
  }
  if (args.rollback && (args.apply || args.deleteObjects)) {
    throw new Error("--rollback no se combina con --apply ni --delete-objects");
  }
  if (args.deleteObjects && !args.apply) {
    throw new Error("--delete-objects requiere --apply");
  }
  if ((args.apply || args.rollback) && !args.manifest) {
    throw new Error("--apply y --rollback requieren --manifest <ruta>");
  }
  return args;
}

export function isDuplicateGuidePath(path) {
  return typeof path === "string" && DUPLICATE_GUIDE_PATH.test(path);
}

export async function loadLocalSharedPlan(sourceRoot) {
  const catalogPath = join(sourceRoot, "data/exam-catalog.json");
  const catalog = JSON.parse(await readFile(catalogPath, "utf8"));
  if (!Array.isArray(catalog) || catalog.length === 0) {
    throw new Error("Catálogo vacío o inválido");
  }
  const sharedEntries = [];
  const ids = new Set();
  for (const item of catalog) {
    if (!item || typeof item.id !== "string" || ids.has(item.id)) {
      throw new Error(
        `Identificador de catálogo duplicado o inválido: ${item?.id ?? "<vacío>"}`,
      );
    }
    ids.add(item.id);
    if (assertSharedPdfItem(item)) sharedEntries.push(item);
  }
  if (sharedEntries.length === 0) {
    throw new Error(
      `El catálogo no contiene documentos compartidos (sharedPdf: true) para ${GUIDE_SOURCE}`,
    );
  }
  const guide = await filePayload(safeSourcePath(sourceRoot, GUIDE_SOURCE));
  const expectedCandidatePaths = [
    ...new Set(
      sharedEntries.map((item) => `pdf/${item.id}/${GUIDE_BASENAME}`),
    ),
  ].sort();
  return {
    catalog,
    sharedEntries,
    guide,
    expectedCandidatePaths,
  };
}

async function fetchBucket(url, serviceRole, fetchImpl) {
  const existing = await request(
    `${url}/storage/v1/bucket/${BUCKET}`,
    { headers: apiHeaders(serviceRole) },
    fetchImpl,
  );
  if (existing?.public !== false) {
    throw new Error(
      `El bucket ${BUCKET} debe permanecer privado; public=${String(existing?.public)}`,
    );
  }
  return { id: existing.id ?? BUCKET, public: false };
}

async function fetchObject(url, serviceRole, path, fetchImpl) {
  const response = await fetchImpl(
    `${url}/storage/v1/object/${BUCKET}/${path}`,
    { headers: apiHeaders(serviceRole) },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GET ${path}: ${response.status} ${await response.text()}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function fetchVersionRows(url, serviceRole, fetchImpl) {
  const rows = await request(
    `${url}/rest/v1/exam_versions?select=id,exam_id,version,pdf_path`,
    { headers: apiHeaders(serviceRole) },
    fetchImpl,
  );
  if (!Array.isArray(rows)) {
    throw new Error("Respuesta inválida de exam_versions");
  }
  return rows;
}

async function patchVersionPdfPath(
  url,
  serviceRole,
  rowId,
  expectedCurrentPath,
  nextPath,
  fetchImpl,
) {
  const updated = await request(
    `${url}/rest/v1/exam_versions?id=eq.${encodeURIComponent(rowId)}&pdf_path=eq.${encodeURIComponent(expectedCurrentPath)}`,
    {
      method: "PATCH",
      headers: {
        ...apiHeaders(serviceRole),
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({ pdf_path: nextPath }),
    },
    fetchImpl,
  );
  if (
    !Array.isArray(updated) ||
    updated.length !== 1 ||
    updated[0]?.pdf_path !== nextPath
  ) {
    throw new Error(
      `No se pudo actualizar exam_versions ${rowId} (${expectedCurrentPath} -> ${nextPath})`,
    );
  }
  return updated[0];
}

export async function buildMigrationPlan({
  sourceRoot,
  supabaseUrl,
  serviceRole,
  fetchImpl = fetch,
}) {
  const url = normalizedUrl(supabaseUrl);
  if (!url) throw new Error("Falta SUPABASE_URL");
  if (!serviceRole) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY");

  const local = await loadLocalSharedPlan(sourceRoot);
  const bucket = await fetchBucket(url, serviceRole, fetchImpl);
  const sharedObject = await fetchObject(
    url,
    serviceRole,
    GUIDE_STORAGE_PATH,
    fetchImpl,
  );
  if (!sharedObject) {
    throw new Error(
      `Falta el objeto compartido ${GUIDE_STORAGE_PATH}; ejecutar primero el importador`,
    );
  }
  const sharedChecksum = sha256(sharedObject);
  if (sharedChecksum !== local.guide.checksum) {
    throw new Error(
      `El objeto compartido ${GUIDE_STORAGE_PATH} no coincide con la guía local: esperado ${local.guide.checksum}, recibido ${sharedChecksum}`,
    );
  }

  const rows = await fetchVersionRows(url, serviceRole, fetchImpl);
  const candidatePaths = new Set(local.expectedCandidatePaths);
  for (const row of rows) {
    if (isDuplicateGuidePath(row.pdf_path)) candidatePaths.add(row.pdf_path);
  }
  const sortedCandidatePaths = [...candidatePaths].sort();
  const rowsToUpdate = rows.filter(
    (row) =>
      candidatePaths.has(row.pdf_path) || isDuplicateGuidePath(row.pdf_path),
  );
  const alreadyMigratedRows = rows.filter(
    (row) => row.pdf_path === GUIDE_STORAGE_PATH,
  );
  const unrelatedRows = rows.filter(
    (row) =>
      typeof row.pdf_path === "string" &&
      row.pdf_path.trim() !== "" &&
      row.pdf_path !== GUIDE_STORAGE_PATH &&
      !isDuplicateGuidePath(row.pdf_path) &&
      !candidatePaths.has(row.pdf_path),
  );
  const nullPdfRows = rows.filter(
    (row) => row.pdf_path === null || row.pdf_path === undefined,
  );

  const candidates = [];
  for (const path of sortedCandidatePaths) {
    const bytes = await fetchObject(url, serviceRole, path, fetchImpl);
    const references = rows
      .filter((row) => row.pdf_path === path)
      .map((row) => row.id)
      .sort();
    if (!bytes) {
      candidates.push({ path, exists: false, references });
      continue;
    }
    const checksum = sha256(bytes);
    if (checksum !== sharedChecksum) {
      throw new Error(
        `El objeto candidato ${path} no coincide con la guía compartida: esperado ${sharedChecksum}, recibido ${checksum}`,
      );
    }
    candidates.push({ path, exists: true, checksum, references });
  }

  return {
    bucket,
    guide: {
      source: GUIDE_SOURCE,
      storagePath: GUIDE_STORAGE_PATH,
      checksum: local.guide.checksum,
      size: local.guide.bytes.length,
    },
    counts: {
      catalogEntries: local.catalog.length,
      sharedCatalogEntries: local.sharedEntries.length,
      totalVersionRows: rows.length,
      rowsToUpdate: rowsToUpdate.length,
      alreadyMigratedRows: alreadyMigratedRows.length,
      unrelatedRows: unrelatedRows.length,
      nullPdfRows: nullPdfRows.length,
      candidatePaths: candidates.length,
      candidateObjectsPresent: candidates.filter((item) => item.exists).length,
      candidateObjectsMissing: candidates.filter((item) => !item.exists).length,
      candidateReferences: rowsToUpdate.length,
    },
    rowsToUpdate: rowsToUpdate
      .map((row) => ({
        id: row.id,
        examId: row.exam_id,
        version: row.version,
        oldPath: row.pdf_path,
        newPath: GUIDE_STORAGE_PATH,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    candidates,
  };
}

async function readManifest(manifestPath) {
  try {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (!manifest || !Array.isArray(manifest.rows)) {
      throw new Error("Manifiesto de migración inválido");
    }
    return manifest;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function assertManifestCompatible(manifest, plan) {
  if (manifest.schemaVersion !== 1 || manifest.bucket !== BUCKET) {
    throw new Error("Manifiesto de migración incompatible (schemaVersion/bucket)");
  }
  if (
    manifest.guide?.storagePath !== GUIDE_STORAGE_PATH ||
    manifest.guide?.checksum !== plan.guide.checksum ||
    manifest.guide?.source !== GUIDE_SOURCE
  ) {
    throw new Error(
      "Manifiesto de migración incompatible con la guía local o la ruta compartida",
    );
  }
}

async function writeManifest(manifestPath, manifest) {
  await writeFile(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
}

export async function applySharedGuideMigration({
  sourceRoot,
  supabaseUrl,
  serviceRole,
  manifestPath,
  deleteObjects = false,
  fetchImpl = fetch,
}) {
  if (!manifestPath) throw new Error("Falta --manifest <ruta>");
  const url = normalizedUrl(supabaseUrl);
  const plan = await buildMigrationPlan({
    sourceRoot,
    supabaseUrl: url,
    serviceRole,
    fetchImpl,
  });

  const existing = await readManifest(manifestPath);
  let manifest;
  if (existing) {
    assertManifestCompatible(existing, plan);
    manifest = existing;
  } else {
    manifest = {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      bucket: BUCKET,
      guide: plan.guide,
      rows: [],
      deletedObjects: [],
      status: "planned",
    };
  }
  manifest.guide = plan.guide;
  const knownRows = new Map(manifest.rows.map((row) => [row.id, row]));
  for (const row of plan.rowsToUpdate) {
    const known = knownRows.get(row.id);
    if (known && known.oldPath !== row.oldPath) {
      throw new Error(
        `Conflicto de manifiesto para exam_versions ${row.id}: ${known.oldPath} != ${row.oldPath}`,
      );
    }
    if (!known) {
      manifest.rows.push(row);
      knownRows.set(row.id, row);
    }
  }
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(manifestPath, manifest);

  let updatedRefs = 0;
  for (const row of plan.rowsToUpdate) {
    await patchVersionPdfPath(
      url,
      serviceRole,
      row.id,
      row.oldPath,
      GUIDE_STORAGE_PATH,
      fetchImpl,
    );
    updatedRefs += 1;
  }

  const candidateSet = new Set(plan.candidates.map((item) => item.path));
  const rowsAfterUpdate = await fetchVersionRows(url, serviceRole, fetchImpl);
  const remainingCandidateReferences = rowsAfterUpdate.filter(
    (row) =>
      candidateSet.has(row.pdf_path) || isDuplicateGuidePath(row.pdf_path),
  );
  if (remainingCandidateReferences.length > 0) {
    throw new Error(
      `Quedan ${remainingCandidateReferences.length} referencias a objetos candidatos; no se borra ningún objeto`,
    );
  }
  const rowsAfterById = new Map(
    rowsAfterUpdate.map((row) => [row.id, row]),
  );
  for (const row of manifest.rows) {
    const current = rowsAfterById.get(row.id);
    if (!current || current.pdf_path !== GUIDE_STORAGE_PATH) {
      throw new Error(
        `La versión ${row.id} no apunta a ${GUIDE_STORAGE_PATH} tras la actualización`,
      );
    }
  }
  manifest.status = "references-applied";
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(manifestPath, manifest);

  const deletedObjects = [];
  if (deleteObjects) {
    const preDeleteRows = await fetchVersionRows(url, serviceRole, fetchImpl);
    const referencesBeforeDelete = preDeleteRows.filter(
      (row) =>
        candidateSet.has(row.pdf_path) || isDuplicateGuidePath(row.pdf_path),
    );
    if (referencesBeforeDelete.length > 0) {
      throw new Error(
        `Hay ${referencesBeforeDelete.length} referencias a candidatos; se cancela el borrado`,
      );
    }
    for (const path of [...candidateSet].sort()) {
      const bytes = await fetchObject(url, serviceRole, path, fetchImpl);
      if (!bytes) continue;
      const checksum = sha256(bytes);
      if (checksum !== plan.guide.checksum) {
        throw new Error(
          `No se borra ${path}: su checksum ${checksum} no coincide con la guía compartida`,
        );
      }
      const response = await fetchImpl(
        `${url}/storage/v1/object/${BUCKET}/${path}`,
        {
          method: "DELETE",
          headers: apiHeaders(serviceRole),
        },
      );
      if (!response.ok && response.status !== 404) {
        throw new Error(
          `DELETE ${path}: ${response.status} ${await response.text()}`,
        );
      }
      if (response.ok) deletedObjects.push(path);
    }
    manifest.deletedObjects = [
      ...new Set([...(manifest.deletedObjects ?? []), ...deletedObjects]),
    ].sort();
    manifest.status = "objects-deleted";
    manifest.updatedAt = new Date().toISOString();
    await writeManifest(manifestPath, manifest);
  }

  return {
    dryRun: false,
    manifestPath,
    bucket: plan.bucket,
    guide: plan.guide,
    updatedRefs,
    alreadyMigratedRows: plan.counts.alreadyMigratedRows,
    rowsTracked: manifest.rows.length,
    remainingCandidateReferences: 0,
    deletedObjects,
    counts: plan.counts,
  };
}

export async function rollbackSharedGuideMigration({
  sourceRoot,
  supabaseUrl,
  serviceRole,
  manifestPath,
  fetchImpl = fetch,
}) {
  if (!manifestPath) throw new Error("Falta --manifest <ruta>");
  const url = normalizedUrl(supabaseUrl);
  if (!url) throw new Error("Falta SUPABASE_URL");
  if (!serviceRole) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY");

  const manifest = await readManifest(manifestPath);
  if (!manifest) throw new Error(`No existe el manifiesto ${manifestPath}`);
  if (manifest.schemaVersion !== 1 || manifest.bucket !== BUCKET) {
    throw new Error("Manifiesto de migración incompatible");
  }
  if (
    manifest.guide?.source !== GUIDE_SOURCE ||
    manifest.guide?.storagePath !== GUIDE_STORAGE_PATH
  ) {
    throw new Error("Manifiesto de migración incompatible con la ruta compartida");
  }
  const local = await loadLocalSharedPlan(sourceRoot);
  if (local.guide.checksum !== manifest.guide.checksum) {
    throw new Error(
      `La guía local (${local.guide.checksum}) no coincide con la del manifiesto (${manifest.guide.checksum}); no se puede restaurar con integridad`,
    );
  }

  const bucket = await fetchBucket(url, serviceRole, fetchImpl);
  const rows = await fetchVersionRows(url, serviceRole, fetchImpl);
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  for (const row of manifest.rows) {
    const current = rowsById.get(row.id);
    if (!current) {
      throw new Error(`No existe exam_versions ${row.id} para revertir`);
    }
    if (
      current.pdf_path !== GUIDE_STORAGE_PATH &&
      current.pdf_path !== row.oldPath
    ) {
      throw new Error(
        `Ruta inesperada en exam_versions ${row.id}: ${current.pdf_path}; se cancela el rollback`,
      );
    }
  }

  let restoredObjects = 0;
  for (const oldPath of [
    ...new Set(manifest.rows.map((row) => row.oldPath)),
  ].sort()) {
    let bytes = await fetchObject(url, serviceRole, oldPath, fetchImpl);
    if (bytes) {
      const checksum = sha256(bytes);
      if (checksum !== manifest.guide.checksum) {
        throw new Error(
          `El objeto ${oldPath} no coincide con la guía del manifiesto: ${checksum}`,
        );
      }
      continue;
    }
    const response = await fetchImpl(
      `${url}/storage/v1/object/${BUCKET}/${oldPath}`,
      {
        method: "POST",
        headers: {
          ...apiHeaders(serviceRole),
          "Content-Type": "application/pdf",
          "x-upsert": "true",
        },
        body: local.guide.bytes,
      },
    );
    if (!response.ok) {
      throw new Error(
        `No se pudo restaurar ${oldPath}: ${response.status} ${await response.text()}`,
      );
    }
    bytes = await fetchObject(url, serviceRole, oldPath, fetchImpl);
    if (!bytes || sha256(bytes) !== manifest.guide.checksum) {
      throw new Error(
        `Checksum inválido tras restaurar ${oldPath}; se cancela el rollback`,
      );
    }
    restoredObjects += 1;
  }

  let restoredRows = 0;
  let alreadyRestoredRows = 0;
  for (const row of manifest.rows) {
    const current = rowsById.get(row.id);
    if (current.pdf_path === row.oldPath) {
      alreadyRestoredRows += 1;
      continue;
    }
    await patchVersionPdfPath(
      url,
      serviceRole,
      row.id,
      GUIDE_STORAGE_PATH,
      row.oldPath,
      fetchImpl,
    );
    restoredRows += 1;
  }

  const rowsAfter = await fetchVersionRows(url, serviceRole, fetchImpl);
  const afterById = new Map(rowsAfter.map((row) => [row.id, row]));
  for (const row of manifest.rows) {
    if (afterById.get(row.id)?.pdf_path !== row.oldPath) {
      throw new Error(
        `La versión ${row.id} no volvió a ${row.oldPath} tras el rollback`,
      );
    }
  }
  manifest.status = "rolled-back";
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(manifestPath, manifest);

  return {
    dryRun: false,
    manifestPath,
    bucket,
    guide: manifest.guide,
    restoredRows,
    alreadyRestoredRows,
    restoredObjects,
    rowsTracked: manifest.rows.length,
  };
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseMigrationArgs(argv);
  const supabaseUrl = normalizedUrl(process.env.SUPABASE_URL);
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl) throw new Error("Falta SUPABASE_URL");
  if (!serviceRole) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY");

  if (args.rollback) {
    const result = await rollbackSharedGuideMigration({
      sourceRoot: args.source,
      supabaseUrl,
      serviceRole,
      manifestPath: args.manifest,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (args.apply) {
    const result = await applySharedGuideMigration({
      sourceRoot: args.source,
      supabaseUrl,
      serviceRole,
      manifestPath: args.manifest,
      deleteObjects: args.deleteObjects,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const plan = await buildMigrationPlan({
    sourceRoot: args.source,
    supabaseUrl,
    serviceRole,
  });
  console.log(JSON.stringify({ dryRun: true, ...plan }, null, 2));
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
