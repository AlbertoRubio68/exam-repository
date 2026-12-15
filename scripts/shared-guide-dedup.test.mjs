import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GUIDE_SOURCE,
  GUIDE_STORAGE_PATH,
  assertSharedPdfItem,
  buildImportPlan,
  ensureBucket,
} from "./import-exam-content.mjs";
import {
  applySharedGuideMigration,
  buildMigrationPlan,
  parseMigrationArgs,
  rollbackSharedGuideMigration,
} from "./migrate-shared-guide.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const ACTUAL_SOURCE = join(ROOT, "content-source");

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function createFixtureSource({ sharedPdfCount = 2 } = {}) {
  const root = await mkdtemp(join(tmpdir(), "exam-shared-guide-"));
  const sourceRoot = join(root, "content-source");
  await mkdir(join(sourceRoot, "documents"), { recursive: true });
  await mkdir(join(sourceRoot, "data"), { recursive: true });
  const guideBytes = Buffer.from("%PDF-1.4 fixture shared guide\n");
  const specificBytes = Buffer.from("%PDF-1.4 fixture specific exam\n");
  await writeFile(join(sourceRoot, GUIDE_SOURCE), guideBytes);
  await writeFile(join(sourceRoot, "documents/specific.pdf"), specificBytes);
  const catalog = [];
  for (let index = 1; index <= sharedPdfCount; index += 1) {
    catalog.push({
      id: `tema-${index}`,
      title: `Tema ${index}`,
      subtitle: `Práctica ${index}`,
      category: "topic",
      questionCount: 1,
      durationMinutes: 10,
      available: true,
      dataFile: `data/tema-${index}.json`,
      pdfFile: GUIDE_SOURCE,
      sharedPdf: true,
    });
  }
  catalog.push({
    id: "specific-1",
    title: "Específico",
    subtitle: "PDF propio",
    category: "official",
    questionCount: 1,
    durationMinutes: 10,
    available: true,
    dataFile: "data/specific-1.json",
    pdfFile: "documents/specific.pdf",
  });
  catalog.push({
    id: "no-pdf",
    title: "Sin PDF",
    subtitle: "Autogenerado",
    category: "generated",
    questionCount: 1,
    durationMinutes: 10,
    available: true,
    dataFile: "data/no-pdf.json",
    pdfFile: null,
  });
  await writeFile(
    join(sourceRoot, "data/exam-catalog.json"),
    `${JSON.stringify(catalog, null, 2)}\n`,
  );
  return { root, sourceRoot, guideBytes, specificBytes };
}

async function createFakeSupabase({
  rows,
  objects,
  bucket = { id: "exam-content", public: false },
  ignorePatchForIds = new Set(),
  fakePatchForIds = new Set(),
}) {
  const state = {
    rows: rows.map((row) => ({ ...row })),
    objects: new Map(objects),
    bucket: { ...bucket },
  };
  const log = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    log.push({
      method: request.method,
      path: url.pathname,
      query: url.search,
      body: body.length > 0 ? Buffer.from(body) : null,
    });

    const send = (status, payload, contentType = "application/json") => {
      response.writeHead(status, { "Content-Type": contentType });
      if (payload === undefined) {
        response.end();
      } else if (Buffer.isBuffer(payload) || typeof payload === "string") {
        response.end(payload);
      } else {
        response.end(JSON.stringify(payload));
      }
    };

    if (
      url.pathname === `/storage/v1/bucket/${state.bucket.id}` &&
      request.method === "GET"
    ) {
      return send(200, state.bucket);
    }
    const objectPrefix = "/storage/v1/object/exam-content/";
    if (url.pathname.startsWith(objectPrefix)) {
      const path = decodeURIComponent(url.pathname.slice(objectPrefix.length));
      if (request.method === "GET") {
        if (!state.objects.has(path)) return send(404, { error: "not_found" });
        return send(200, state.objects.get(path), "application/pdf");
      }
      if (request.method === "POST") {
        state.objects.set(path, Buffer.from(body));
        return send(200, { path });
      }
      if (request.method === "DELETE") {
        if (!state.objects.has(path)) return send(404, { error: "not_found" });
        state.objects.delete(path);
        return send(200, { deleted: path });
      }
    }
    if (
      url.pathname === "/rest/v1/exam_versions" &&
      request.method === "GET"
    ) {
      return send(200, state.rows);
    }
    if (
      url.pathname === "/rest/v1/exam_versions" &&
      request.method === "PATCH"
    ) {
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      const pdfPath = url.searchParams
        .get("pdf_path")
        ?.replace(/^eq\./, "");
      const payload = JSON.parse(body.toString("utf8"));
      const matches = state.rows.filter(
        (row) =>
          (!id || row.id === id) && (!pdfPath || row.pdf_path === pdfPath),
      );
      if (ignorePatchForIds.has(id)) return send(200, []);
      if (fakePatchForIds.has(id)) {
        return send(
          200,
          matches.map((row) => ({ ...row, pdf_path: payload.pdf_path })),
        );
      }
      for (const row of matches) row.pdf_path = payload.pdf_path;
      return send(
        200,
        matches.map((row) => ({ ...row })),
      );
    }
    return send(404, { error: "unexpected_route" });
  });
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    state,
    log,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function createMigrationFixture(options = {}) {
  const fixture = await createFixtureSource(options);
  const guide = fixture.guideBytes;
  const objects = new Map([
    [GUIDE_STORAGE_PATH, guide],
    ["pdf/tema-1/guia-estudi-agentrural.pdf", guide],
    ["pdf/tema-2/guia-estudi-agentrural.pdf", guide],
    ["pdf/specific-1/specific.pdf", fixture.specificBytes],
  ]);
  for (const [path] of options.corruptCandidatePaths ?? []) {
    objects.set(path, Buffer.from("%PDF-1.4 corrupt candidate\n"));
  }
  const rows = [
    {
      id: "v-1",
      exam_id: "tema-1",
      version: "v1",
      pdf_path: "pdf/tema-1/guia-estudi-agentrural.pdf",
    },
    {
      id: "v-1-old",
      exam_id: "tema-1",
      version: "v0",
      pdf_path: "pdf/tema-1/guia-estudi-agentrural.pdf",
    },
    {
      id: "v-2",
      exam_id: "tema-2",
      version: "v1",
      pdf_path: "pdf/tema-2/guia-estudi-agentrural.pdf",
    },
    {
      id: "v-already",
      exam_id: "tema-1",
      version: "v2",
      pdf_path: GUIDE_STORAGE_PATH,
    },
    {
      id: "v-specific",
      exam_id: "specific-1",
      version: "v1",
      pdf_path: "pdf/specific-1/specific.pdf",
    },
    {
      id: "v-null",
      exam_id: "no-pdf",
      version: "v1",
      pdf_path: null,
    },
  ];
  const supabase = await createFakeSupabase({
    rows,
    objects,
    bucket: options.bucket,
    ignorePatchForIds: options.ignorePatchForIds,
    fakePatchForIds: options.fakePatchForIds,
  });
  return { ...fixture, rows, objects, supabase };
}

async function cleanupFixture(fixture) {
  await fixture.supabase.close();
  await rm(fixture.root, { recursive: true, force: true });
}

async function withMigrationFixture(options, fn) {
  const fixture = await createMigrationFixture(options);
  try {
    await fn(fixture);
  } finally {
    await cleanupFixture(fixture);
  }
}

describe("importador con guía compartida", () => {
  it("mapea las referencias compartidas a la ruta única y mantiene PDFs propios independientes", async () => {
    const catalog = JSON.parse(
      await readFile(join(ACTUAL_SOURCE, "data/exam-catalog.json"), "utf8"),
    );
    const plan = await buildImportPlan({
      sourceRoot: ACTUAL_SOURCE,
      version: "test",
    });
    const sharedCatalogEntries = catalog.filter(
      (item) => item.sharedPdf === true,
    );
    assert.ok(sharedCatalogEntries.length >= 25);

    const sharedIds = new Set(sharedCatalogEntries.map((item) => item.id));
    for (const entry of plan.entries) {
      if (sharedIds.has(entry.item.id)) {
        assert.equal(entry.sharedPdf, true);
        assert.equal(entry.pdfPath, GUIDE_STORAGE_PATH);
        assert.equal(entry.pdf, null);
        assert.equal(entry.pdfChecksum, plan.guide.checksum);
      } else if (entry.item.pdfFile) {
        assert.equal(entry.sharedPdf, false);
        assert.equal(
          entry.pdfPath,
          `pdf/${entry.item.id}/${basename(entry.item.pdfFile)}`,
        );
        assert.notEqual(entry.pdfPath, GUIDE_STORAGE_PATH);
        assert.ok(entry.pdf?.bytes.length > 0);
      } else {
        assert.equal(entry.pdfPath, null);
      }
    }

    for (const versionRow of plan.versionRows) {
      if (sharedIds.has(versionRow.exam_id)) {
        assert.equal(versionRow.pdf_path, GUIDE_STORAGE_PATH);
      }
    }
    assert.equal(
      new Set(
        plan.versionRows
          .filter((row) => sharedIds.has(row.exam_id))
          .map((row) => row.pdf_path),
      ).size,
      1,
    );
  });

  it("rechaza una referencia a la guía sin marca sharedPdf y una marca compartida con otro PDF", () => {
    assert.throws(
      () => assertSharedPdfItem({ id: "tema-1", pdfFile: GUIDE_SOURCE }),
      /debe declarar sharedPdf: true/,
    );
    assert.throws(
      () =>
        assertSharedPdfItem({
          id: "tema-1",
          pdfFile: "documents/specific.pdf",
          sharedPdf: true,
        }),
      /solo es válido para/,
    );
    assert.throws(
      () => assertSharedPdfItem({ id: "tema-1", sharedPdf: true }),
      /requiere pdfFile/,
    );
  });

  it("ensureBucket crea y mantiene el bucket privado", async () => {
    const calls = [];
    const fetchImpl = async (url, options = {}) => {
      calls.push({ url, method: options.method ?? "GET", body: options.body });
      if (url.endsWith("/storage/v1/bucket") && options.method === "POST") {
        return new Response("exists", { status: 409 });
      }
      if (url.endsWith("/storage/v1/bucket/exam-content")) {
        if (options.method === "PUT") return new Response(null, { status: 200 });
        return jsonResponse({ id: "exam-content", public: true });
      }
      return jsonResponse({ error: "unexpected" }, 500);
    };
    await ensureBucket("https://example.invalid", "test-role", false, fetchImpl);
    assert.deepEqual(
      calls.map((call) => call.method),
      ["POST", "GET", "PUT"],
    );
    assert.equal(JSON.parse(calls[0].body).public, false);
    assert.deepEqual(JSON.parse(calls[2].body), { public: false });

    const noDryRunCalls = [];
    await ensureBucket(
      "https://example.invalid",
      "test-role",
      true,
      async (...args) => {
        noDryRunCalls.push(args);
        return jsonResponse({});
      },
    );
    assert.equal(noDryRunCalls.length, 0);

    const privateCalls = [];
    await ensureBucket(
      "https://example.invalid",
      "test-role",
      false,
      async (url, options = {}) => {
        privateCalls.push({ url, method: options.method ?? "GET" });
        if (url.endsWith("/storage/v1/bucket") && options.method === "POST") {
          return new Response("exists", { status: 409 });
        }
        return jsonResponse({ id: "exam-content", public: false });
      },
    );
    assert.deepEqual(
      privateCalls.map((call) => call.method),
      ["POST", "GET"],
    );
  });
});

describe("migración local de la guía compartida", () => {
  it("el plan es de solo lectura, cuenta referencias y valida hashes y bucket privado", async () => {
    await withMigrationFixture({}, async (fixture) => {
      const plan = await buildMigrationPlan({
        sourceRoot: fixture.sourceRoot,
        supabaseUrl: fixture.supabase.url,
        serviceRole: "test-role",
      });
      assert.deepEqual(plan.bucket, { id: "exam-content", public: false });
      assert.equal(plan.guide.storagePath, GUIDE_STORAGE_PATH);
      assert.equal(plan.counts.sharedCatalogEntries, 2);
      assert.equal(plan.counts.totalVersionRows, 6);
      assert.equal(plan.counts.rowsToUpdate, 3);
      assert.equal(plan.counts.alreadyMigratedRows, 1);
      assert.equal(plan.counts.unrelatedRows, 1);
      assert.equal(plan.counts.nullPdfRows, 1);
      assert.equal(plan.counts.candidatePaths, 2);
      assert.equal(plan.counts.candidateObjectsPresent, 2);
      assert.equal(plan.counts.candidateReferences, 3);
      assert.deepEqual(
        plan.candidates.map((candidate) => candidate.path),
        [
          "pdf/tema-1/guia-estudi-agentrural.pdf",
          "pdf/tema-2/guia-estudi-agentrural.pdf",
        ],
      );
      assert.ok(plan.candidates.every((candidate) => candidate.exists));
      assert.equal(
        plan.rowsToUpdate.every((row) => row.newPath === GUIDE_STORAGE_PATH),
        true,
      );
      assert.equal(
        fixture.supabase.log.some((entry) =>
          ["PATCH", "DELETE", "POST", "PUT"].includes(entry.method),
        ),
        false,
      );
      assert.equal(
        fixture.supabase.state.rows.find((row) => row.id === "v-specific")
          .pdf_path,
        "pdf/specific-1/specific.pdf",
      );
    });
  });

  it("aplica referencias antes de borrar, verifica cero referencias, es idempotente y permite rollback", async () => {
    await withMigrationFixture({}, async (fixture) => {
      const manifestPath = join(fixture.root, "private/manifest.json");
      await mkdir(join(fixture.root, "private"), { recursive: true });

      const applied = await applySharedGuideMigration({
        sourceRoot: fixture.sourceRoot,
        supabaseUrl: fixture.supabase.url,
        serviceRole: "test-role",
        manifestPath,
      });
      assert.equal(applied.updatedRefs, 3);
      assert.equal(applied.remainingCandidateReferences, 0);
      assert.deepEqual(applied.deletedObjects, []);
      assert.equal(
        fixture.supabase.state.rows.find((row) => row.id === "v-specific")
          .pdf_path,
        "pdf/specific-1/specific.pdf",
      );
      for (const id of ["v-1", "v-1-old", "v-2"]) {
        assert.equal(
          fixture.supabase.state.rows.find((row) => row.id === id).pdf_path,
          GUIDE_STORAGE_PATH,
        );
      }
      assert.ok(fixture.supabase.state.objects.has(GUIDE_STORAGE_PATH));
      assert.ok(
        fixture.supabase.state.objects.has(
          "pdf/tema-1/guia-estudi-agentrural.pdf",
        ),
      );
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      assert.equal(manifest.status, "references-applied");
      assert.equal(manifest.rows.length, 3);
      assert.equal((await stat(manifestPath)).mode & 0o777, 0o600);
      assert.equal(
        fixture.supabase.log.some((entry) => entry.method === "DELETE"),
        false,
      );

      const deleted = await applySharedGuideMigration({
        sourceRoot: fixture.sourceRoot,
        supabaseUrl: fixture.supabase.url,
        serviceRole: "test-role",
        manifestPath,
        deleteObjects: true,
      });
      assert.equal(deleted.updatedRefs, 0);
      assert.equal(deleted.deletedObjects.length, 2);
      assert.equal(deleted.rowsTracked, 3);
      assert.equal(
        fixture.supabase.state.objects.has(
          "pdf/tema-1/guia-estudi-agentrural.pdf",
        ),
        false,
      );
      assert.equal(
        fixture.supabase.state.objects.has(
          "pdf/tema-2/guia-estudi-agentrural.pdf",
        ),
        false,
      );
      assert.ok(
        fixture.supabase.state.objects.has("pdf/specific-1/specific.pdf"),
      );
      assert.ok(fixture.supabase.state.objects.has(GUIDE_STORAGE_PATH));

      const deletionIndexes = fixture.supabase.log
        .map((entry, index) => ({ ...entry, index }))
        .filter((entry) => entry.method === "DELETE")
        .map((entry) => entry.index);
      const lastPatchIndex = Math.max(
        ...fixture.supabase.log
          .map((entry, index) => ({ ...entry, index }))
          .filter((entry) => entry.method === "PATCH")
          .map((entry) => entry.index),
      );
      assert.ok(deletionIndexes.every((index) => index > lastPatchIndex));

      const repeated = await applySharedGuideMigration({
        sourceRoot: fixture.sourceRoot,
        supabaseUrl: fixture.supabase.url,
        serviceRole: "test-role",
        manifestPath,
        deleteObjects: true,
      });
      assert.equal(repeated.updatedRefs, 0);
      assert.deepEqual(repeated.deletedObjects, []);

      const rolledBack = await rollbackSharedGuideMigration({
        sourceRoot: fixture.sourceRoot,
        supabaseUrl: fixture.supabase.url,
        serviceRole: "test-role",
        manifestPath,
      });
      assert.equal(rolledBack.restoredRows, 3);
      assert.equal(rolledBack.alreadyRestoredRows, 0);
      assert.equal(rolledBack.restoredObjects, 2);
      for (const id of ["v-1", "v-1-old"]) {
        assert.equal(
          fixture.supabase.state.rows.find((row) => row.id === id).pdf_path,
          "pdf/tema-1/guia-estudi-agentrural.pdf",
        );
      }
      assert.equal(
        fixture.supabase.state.rows.find((row) => row.id === "v-2").pdf_path,
        "pdf/tema-2/guia-estudi-agentrural.pdf",
      );
      assert.equal(
        fixture.supabase.state.rows.find((row) => row.id === "v-specific")
          .pdf_path,
        "pdf/specific-1/specific.pdf",
      );
      assert.deepEqual(
        fixture.supabase.state.objects.get(
          "pdf/tema-1/guia-estudi-agentrural.pdf",
        ),
        fixture.guideBytes,
      );
      assert.deepEqual(
        fixture.supabase.state.objects.get(
          "pdf/tema-2/guia-estudi-agentrural.pdf",
        ),
        fixture.guideBytes,
      );

      const repeatedRollback = await rollbackSharedGuideMigration({
        sourceRoot: fixture.sourceRoot,
        supabaseUrl: fixture.supabase.url,
        serviceRole: "test-role",
        manifestPath,
      });
      assert.equal(repeatedRollback.restoredRows, 0);
      assert.equal(repeatedRollback.alreadyRestoredRows, 3);
      assert.equal(repeatedRollback.restoredObjects, 0);
    });
  });

  it("bloquea la migración si el bucket no está privado sin escribir nada", async () => {
    await withMigrationFixture(
      { bucket: { id: "exam-content", public: true } },
      async (fixture) => {
        const manifestPath = join(fixture.root, "manifest.json");
        await assert.rejects(
          applySharedGuideMigration({
            sourceRoot: fixture.sourceRoot,
            supabaseUrl: fixture.supabase.url,
            serviceRole: "test-role",
            manifestPath,
            deleteObjects: true,
          }),
          /debe permanecer privado/,
        );
        assert.equal(
          fixture.supabase.log.some((entry) =>
            ["PATCH", "DELETE", "POST", "PUT"].includes(entry.method),
          ),
          false,
        );
        assert.equal(
          fixture.supabase.state.objects.has(GUIDE_STORAGE_PATH),
          true,
        );
      },
    );
  });

  it("bloquea la migración si un objeto candidato no coincide con el hash de la guía", async () => {
    await withMigrationFixture(
      { corruptCandidatePaths: [["pdf/tema-2/guia-estudi-agentrural.pdf"]] },
      async (fixture) => {
        const manifestPath = join(fixture.root, "manifest.json");
        await assert.rejects(
          applySharedGuideMigration({
            sourceRoot: fixture.sourceRoot,
            supabaseUrl: fixture.supabase.url,
            serviceRole: "test-role",
            manifestPath,
            deleteObjects: true,
          }),
          /no coincide con la guía compartida/,
        );
        assert.equal(
          fixture.supabase.log.some((entry) =>
            ["PATCH", "DELETE", "POST", "PUT"].includes(entry.method),
          ),
          false,
        );
        assert.equal(
          fixture.supabase.state.rows.find((row) => row.id === "v-1")
            .pdf_path,
          "pdf/tema-1/guia-estudi-agentrural.pdf",
        );
      },
    );
  });

  it("no borra objetos si tras actualizar quedan referencias a candidatos", async () => {
    await withMigrationFixture(
      { fakePatchForIds: new Set(["v-1"]) },
      async (fixture) => {
        const manifestPath = join(fixture.root, "manifest.json");
        await assert.rejects(
          applySharedGuideMigration({
            sourceRoot: fixture.sourceRoot,
            supabaseUrl: fixture.supabase.url,
            serviceRole: "test-role",
            manifestPath,
            deleteObjects: true,
          }),
          /Quedan 1 referencias a objetos candidatos/,
        );
        assert.equal(
          fixture.supabase.log.some((entry) => entry.method === "DELETE"),
          false,
        );
        assert.ok(
          fixture.supabase.state.objects.has(
            "pdf/tema-1/guia-estudi-agentrural.pdf",
          ),
        );
        assert.ok(
          fixture.supabase.state.objects.has(
            "pdf/tema-2/guia-estudi-agentrural.pdf",
          ),
        );
      },
    );
  });

  it("valida las combinaciones de flags de la CLI", () => {
    assert.throws(
      () => parseMigrationArgs(["--delete-objects"]),
      /requiere --apply/,
    );
    assert.throws(
      () => parseMigrationArgs(["--apply"]),
      /requieren --manifest/,
    );
    assert.throws(
      () => parseMigrationArgs(["--rollback", "--apply", "--manifest", "/tmp/m"]),
      /no se combina/,
    );
    const parsed = parseMigrationArgs([
      "--apply",
      "--delete-objects",
      "--manifest",
      "/tmp/manifest.json",
      "--source",
      ACTUAL_SOURCE,
    ]);
    assert.equal(parsed.apply, true);
    assert.equal(parsed.deleteObjects, true);
    assert.equal(parsed.manifest, "/tmp/manifest.json");
  });
});
