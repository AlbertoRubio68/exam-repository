# Private version promotion — PREPARED, NOT APPLIED

## Reset-aware migration (additive)

`20261213000000_exam_version_promotion_with_reset_v1.sql` adds
`public.promote_exam_versions_with_reset_v1(p_payload jsonb)` while leaving the
previous `promote_exam_versions_v1` migration/function intact. This is the runner's
RPC. It reuses the existing idempotency receipt ledger, CAS, ordered parent locks,
READ COMMITTED requirement and service-role-only SECURITY INVOKER contract.

Only after a new target passes validation, receipt/replay handling, current-row
CAS and immutable-collision checks, the function deletes `exam_attempts` for the
promoted `exam_id`. Answers are removed through the existing attempt FK cascade.
This includes in-progress and submitted attempts for all learners; it does not
modify profiles/Auth, entitlements, Stripe data, catalog, historical versions,
PDFs, or attempts belonging to other exams. The deletion, pointer change, version
insert and receipt result are one transaction. Failure rolls all of them back.
Exact replay skips reset, so subsequent learner activity is preserved. PostgreSQL
integration cases are prepared, but engine execution remains required evidence.

# Private version promotion v1 — PREPARED, NOT APPLIED

Candidate based on `9127148e6be402d2559139f450b24133edb36c0e`.
This document is a technical proposal/runbook, not operational approval. No hosted
migration, RPC call, Storage upload, import, deployment, push or PR was performed
in its preparation. The 69 legacy topic references are outside this change.

## Boundary and API

`20261214000000_exam_attempt_version_barriers.sql` is prepared but not applied. Attempt inserts/updates and answer inserts/updates acquire `FOR SHARE` on their catalog row before checking that the referenced version remains current. This serializes activity writes with the promotion/reset RPC's `FOR UPDATE`; stale attempts and answer writes fail closed, and reset deletion cascades answers.

`submit_exam_attempt_v1(p_user_id uuid, p_attempt_id uuid, p_answers jsonb, p_score numeric)` is `SECURITY INVOKER`, fixes `search_path` to `pg_catalog`, and is executable only by `service_role`. `submit-exam` derives `p_user_id` from the already verified JWT (never from request JSON); the RPC checks attempt ownership and atomically upserts corrected answers and closes/scores the attempt. Missing/reset attempts return `{"status":"reset"}`; mismatched ownership returns `{"status":"forbidden"}`. Scoring remains in the Edge Function. PostgreSQL concurrency behavior must be exercised by `scripts/promote-exam-versions.pg.integration.mjs`; it is not established by Node-only tests.

`get-pdf-url` remains read-only and signs only after checking attempt ownership and that the attempt's version is current. Already-issued signed URLs are not retroactively revoked; their configured TTL remains the exposure bound.

`20261211000000_exam_version_promotion_v1.sql` proposes
`public.promote_exam_versions_v1(p_payload jsonb)` and a backend-only receipt
ledger `public.exam_version_promotions_v1`. API v1 accepts exactly:

```json
{
  "request_id": "00000000-0000-4000-8000-000000000100",
  "entries": [{
    "exam_id": "synthetic",
    "expected_current_id": "00000000-0000-4000-8000-000000000001",
    "id": "00000000-0000-4000-8000-000000000002",
    "version": "v2",
    "content_path": "exams/synthetic/v2-<64 lowercase hex characters>.json",
    "checksum": "<64 lowercase hex characters>",
    "pdf_path": null
  }]
}
```

The placeholders above are explanatory, deliberately not valid input. IDs and
versions are bounded ASCII tokens. UUIDs and hashes must be canonical lowercase;
all fields are required, unknown fields rejected, batches contain 1–100 distinct
exams and target UUIDs. Paths are derived from exam/version/hash, not arbitrary
URLs. `pdf_path` must equal the current row (including null); documents, catalog,
prices, question authoring and guide replacement are unsupported. Unknown exams,
missing current, stale UUID, reused target UUID/version/path and malformed input
fail closed. The existing immediate partial unique index prevents multiple
current rows; the function also requires exactly one current. This is an update
API, not an initialization or historical-reactivation API.

## Transaction, isolation and immutable history

1. Insert/lock request receipt. A conflicting request ID waits for the winner;
   a subsequent statement sees its committed receipt under READ COMMITTED.
   Reusing the request ID with divergent JSON (including array order) fails.
2. Lock existing `exam_catalog` parents, in `COLLATE "C"` exam-ID order, before
   reading any current row in subsequent statements. The catalog is only locked,
   never updated. Parent locks also cover the missing-current failure case.
3. For each exam, compare current UUID and PDF to the authorized predecessor.
   Reject preexisting targets rather than upserting their metadata or reviving
   history. Change **only** the predecessor's `is_current` to false, then insert
   the successor using the caller's fixed UUID and immutable metadata.
4. Store receipt result in the same transaction. An exception in any exam rolls
   back every pointer, insertion and receipt in the batch. No exception handler
   swallows the error. No intermediate commit or compensating REST PATCH exists.

The two SQL statements (deactivate then insert) accommodate the **immediate**
partial unique index. MVCC readers outside the transaction see the old committed
current until commit, then the new one; they cannot observe the internal gap.
Under READ COMMITTED, a function declared VOLATILE obtains fresh statement
snapshots after waiting on parent locks. A second cooperative promoter therefore
sees the winner's UUID and fails its stale CAS, rather than silently replacing it.
Higher isolation levels are rejected instead of claiming the same semantics.
These are the design arguments; **engine execution remains required evidence**.

Old UUIDs, timestamps, paths, checksums and other metadata are not overwritten or
deleted. Existing attempt foreign keys continue to reference their original rows.
Exact retries verify the receipt and every currently visible target's identity;
if another promotion has advanced any exam, the retry fails without reactivation.
A preexisting target without this request's successful receipt is a collision,
even if its metadata matches. There is no `ON CONFLICT DO UPDATE` on versions.

All publishers must use this protocol. `service_role` already has direct table
writes in the historical schema: this migration does not revoke them or claim to
protect against malicious/uncooperative privileged writers. The unique index/FKs
remain backstops, not a substitute for writer coordination.

## Privileges

The function is SECURITY INVOKER, with `search_path = pg_catalog`, and all
application relations/types are schema-qualified. Existing service-role table
privileges/RLS bypass suffice; no definer escalation is needed. PUBLIC, anon and
authenticated lose EXECUTE explicitly. Only service_role is granted EXECUTE.
The receipt ledger has RLS, no client policies/grants, and only backend
SELECT/INSERT/UPDATE grants. Clients gain no paths, object keys or rights.
No other table, RLS policy, historical migration or client code is altered.
The ledger is small metadata, not learner history; no automatic purge is proposed.

## Runner and Storage order

`promote-private-content.mjs` accepts `--plan <local-plan.json>` and defaults to
**offline dry-run**, without reading Supabase credentials. Each entry additionally
has `contentFile` relative to the plan's directory. It must resolve inside that
directory (including symlinks); the CLI replaces that field with in-memory bytes.
Do not include credentials in plans. Byte SHA-256, JSON examId, UUIDs, identity
fields and exact target path are checked offline. This is not a replacement for
upstream complete dataset/PDF validation; that remains mandatory before adoption.

Only an explicitly authorized future `--apply` reads `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` from the secure environment. Never supply keys as
arguments/chat/files. Backend transport rejects non-HTTPS origins, credentials in
URLs and redirects; each fetch has a 15-second deadline and errors omit bodies.
No bucket creation/visibility mutation, catalog write, PDF or guide upload occurs.

Order: validate → read own receipt → check every expected current/PDF → create-only
new JSON uploads (`x-upsert: false`) → authenticated read/hash of **every** object →
recheck current/PDF → single batch RPC → independent receipt/current-identity read.
A Storage 409 is only tolerated to read/hash a prior orphan object, never overwrite
it. Other statuses (including providers reporting duplicate objects as 400) stop;
they are not silently classified as safe conflicts. A divergent object hash stops
before promotion. Storage and SQL are not one transaction: SQL cannot prove object
existence/hash and the ledger is not a Storage receipt. Exclusive authorized
publisher access is required between readback and promotion; later privileged
Storage mutation is outside this guarantee.

The legacy importer remains a validation-only compatibility route. **All legacy
non-dry writes, including initialization, are disabled before content/dependency
or network access**; initialization needs a separate reviewed authorized procedure.
This deliberately prevents its old shared-object overwrite / PATCH / full-row
upsert path from bypassing the update protocol. No unsafe fallback flag exists.

## Ambiguous timeout, recovery and release gates

- Retain the exact plan, byte hashes, request UUID, predecessor UUIDs and target
  UUIDs in the authorized operator's private execution record.
- If RPC response is lost, read **this request's** ledger entry and compare the
  complete payload, then read all current target identities. Never infer success
  just from a matching version label, retry blindly, PATCH old rows back, or
  manufacture a new request ID to circumvent CAS.
- Receipt absent/unreadable/divergent, metadata drift or superseded target: STOP.
  A timed-out transaction may still be pending; an absent receipt is not proof of
  rollback. Resolve via bounded later read-only reconciliation by an authorized
  operator. An exact completed retry is observation only, no upload/RPC replay.
- Precommit failures roll back DB state; unreferenced Storage objects may remain.
  **Do not delete them or history** as automatic cleanup. A committed erroneous
  publication requires a newly authorized forward correction with fresh version,
  UUID and object, expected-current CAS, normal validation and review. It does not
  reactivate an old row or override a concurrent publisher. This candidate provides
  no automatic historical rollback API or guarantee of remote recovery access.
- Dataset gates (including all 559 references), fresh independent review/QA,
  PostgreSQL CI at the final PR SHA, and separate owner migration/import consent
  are prerequisites. Nothing here approves runtime use or releases earlier STOPs.

## Referencias: 61 verificadas y 8 excepciones intactas

De las 69 referencias heredadas auditadas, el candidato incluye 61 correcciones
(57 de la preparación revisada más R003, R023, R031 y R061 de la continuación)
y deja intactas 8. El propietario acepta que esas 8 puedan seguir mostrando una
referencia inexacta a los alumnos hasta que exista evidencia verificable; no se
corrigen por esta vía.

El gate global de referencias se ejecutó con **exit 1**: 353/361 literales y 198
`unmapped` intactas. Esas son las cifras publicadas. No se han convertido fallos
a `unmapped` ni se ha modificado el matcher ni el importador. El estado del
dataset global es **NO_APTO**; no se ha hecho `done` a APTO ni se han transferido
pruebas simuladas o con transporte simulado al motor real.

| ID | Banco / pregunta | Referencia actual | Página esperada | Motivo | Estado |
| --- | --- | --- | --- | --- | --- |
| R001 | tema-especific-1 / pregunta 2 | `studyReference.anchor`; página 114 | no acreditada (sin hallazgo previo) | límite Unicode / frontera de tokens; relevancia documental pendiente | pendiente de evidencia verificable |
| R011 | tema-especific-12 / pregunta 1 | `studyReference.anchor`; página 398 | no acreditada (sin hallazgo previo) | límite Unicode / frontera de tokens; relevancia documental pendiente | pendiente de evidencia verificable |
| R047 | tema-especific-5 / pregunta 3 | `studyReference.anchor`; página 232 | no acreditada (sin hallazgo previo) | espaciado; relevancia documental pendiente | pendiente de evidencia verificable |
| R049 | tema-especific-5 / pregunta 5 | `studyReference.anchor`; página 217 | no acreditada (sin hallazgo previo) | límite Unicode / frontera de tokens; relevancia documental pendiente | pendiente de evidencia verificable |
| R050 | tema-especific-6 / pregunta 1 | `studyReference.anchor`; página 241 | no acreditada (sin hallazgo previo) | límite Unicode / frontera de tokens; relevancia documental pendiente | pendiente de evidencia verificable |
| R060 | tema-especific-8 / pregunta 3 | `studyReference.anchor`; página 312 | no acreditada (sin hallazgo previo) | límite Unicode y espaciado; relevancia documental pendiente | pendiente de evidencia verificable |
| R062 | tema-especific-9 / pregunta 2 | `studyReference.anchor`; página 340 | no acreditada (sin hallazgo previo) | límite Unicode / frontera de tokens; relevancia documental pendiente | pendiente de evidencia verificable |
| R063 | tema-general-1 / pregunta 1 | `studyReference.anchor`; página 24 | no acreditada (sin hallazgo previo) | espaciado; relevancia documental pendiente | pendiente de evidencia verificable |

Las ocho filas conservan el campo afectado `studyReference.anchor`, el literal
original no verificado y la relevancia documental `PENDING_SEMANTIC_REVIEW`. La
página declarada por el candidato es la de la columna anterior; el inventario no
proporciona una página esperada. El literal de `anchor`/`label` no se reproduce
en este documento por política (no se copian anclas ni texto del PDF): permanece
en la propuesta privada autorizada y en los inventarios de evidencia. No se
incluye contenido literal de preguntas ni del guía.

## Preparación, versiones y estado real

Preparación local y sin efectos remotos. No se han ejecutado push, PR,
migración, import, deploy, pagos, instalaciones ni cambios en ramas o worktrees
ajenos. Las migraciones `20261211000000_exam_version_promotion_v1.sql`,
`20261213000000_exam_version_promotion_with_reset_v1.sql` y
`20261214000000_exam_attempt_version_barriers.sql` están PREPARADAS y **NO
APLICADAS**. El motor PostgreSQL real es
`PENDIENTE_DE_EJECUCION_EN_PR`: no hay PASS, no se ha ejecutado SQL y no se
puede afirmar el reset transaccional como verificado.

El candidato consolidado es `ee30032201efe81c8e397e964d25158f3daccac3` sobre la
base `9127148e6be402d2559139f450b24133edb36c0e`; su árbol se verificó idéntico
en esta rama tras el cherry-pick exacto del rango. El alcance son 40 rutas
(16 backend + 24 `content-source/data/topics/*.json`), sin `official/` ni PDFs.
Los artefactos de evidencia locales (`docs/t_51b5a02c-validation-evidence.md`,
`docs/t_eac66f26-validation-evidence.md`) documentan pruebas Node con transporte
simulado, no PostgreSQL. El CI sintético es un workflow PR-only que inicializa un
clúster desechable con los binarios PostgreSQL 16 del runner `ubuntu-24.04`, datos
sintéticos y TCP loopback, sin credenciales, Docker, servicios ni instalaciones.
Su ejecución debe verificarse en la cabeza final del PR; al no existir PR abierto
no hay run URLs ni IDs de ejecución que publicar.

### Reinicio por `exam_id`, replay y carreras

Toda actualización **real** de contenido, incluidas las referencias, reinicia
intentos, respuestas, resultados y progreso **solo del `exam_id` objetivo**, para
todos los learners e incluidos los intentos `inprogress`. Cuentas, compras,
permisos y datos de otros exámenes permanecen intactos; las respuestas se eliminan
por la cascada del intento. El reenvío exacto (`replay`) omite el reinicio, de modo
que la actividad posterior del learner se conserva. Un segundo promotor cooperativo
ve la UUID del ganador y falla su CAS obsoleto en lugar de sustituirlo en silencio;
las carreras se resuelven con bloqueo de padres en orden `COLLATE "C"` y CAS, no
con reintentos ciegos. No se ha ejecutado el motor, por lo que este comportamiento
es el diseño verificado por inspección y tests simulados, no una ejecución real.

### Rollback, concurrencia y PDF

No existe API automática de rollback histórico ni garantía de acceso remoto de
recuperación. Una publicación errónea ya confirmada requiere una corrección
hacia delante autorizada, con versión, UUID y objeto nuevos, CAS esperado,
validación y revisión; no reactiva una fila antigua ni sobrescribe a un promotor
concurrente. Ante un timeout ambiguo se lee el recibo de esa petición y se comparan
identidades; un recibo ausente no prueba rollback y no se debe reintentar a ciegas
ni reaplicar `PATCH` a filas antiguas. Las escrituras de actividad toman `FOR
SHARE` sobre la fila del catálogo antes de comprobar la versión actual, mientras
la RPC de promoción/reinicio toma `FOR UPDATE`; el catálogo se bloquea pero no se
actualiza. `get-pdf-url` sigue siendo solo lectura: firma únicamente tras comprobar
propiedad y que la versión del intento sea actual, no revoca en retrospectiva las
URLs firmadas ya emitidas (su TTL es el límite de exposición) y no permite subir
ni mutar PDFs; `pdf_path` debe coincidir con la fila actual, incluido `null`.

### Seguridad y límites operativos

La RPC es `SECURITY INVOKER` con `search_path = pg_catalog` y solo se concede
EXECUTE a `service_role`; PUBLIC, anon y authenticated pierden EXECUTE. El libro
de recibos tiene RLS, sin políticas ni concesiones para clientes. No se incluyen
credenciales en planes, argumentos, chat ni documentos; las URLs firmadas y los
secrets no se documentan. La función no revoca las escrituras directas de
`service_role` históricas ni protege de escritores privilegiados maliciosos; los
índices únicos y FK son backstops, no sustituyen la coordinación de escritores.
No hay purga automática del libro, backups ni restauración fuera de alcance de
esta fase. Los controles de dataset, la revisión independiente y el consentimiento
separado del propietario para migración/import son prerrequisitos; nada aquí
aprobó uso en ejecución ni liberó STOPs previos.

## Executable evidence and remaining gap

Local Node tests exercise actual validation/CLI and orchestration with explicitly
**mocked** backend transport. They do not prove transactions, locks, permissions,
RLS or FKs. The PostgreSQL suite uses psql and the actual historical schema plus
the proposed migration, with synthetic auth/roles/data only:

```sh
node --test scripts/promote-exam-versions.test.mjs
# Dedicated EMPTY disposable loopback DB ONLY; creates roles/schema and truncates fixtures.
PROMOTION_TEST_DATABASE_URL=postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/promotion_test \
  node --test --test-timeout=90000 scripts/promote-exam-versions.pg.integration.mjs
```

Tests cover success, immutable history/attempt FK, exact retry, injected failure
**after deactivation** on insert, successful reverse-order batch, batch rollback,
stale CAS, collision, divergent retry, superseded retry, invalid input/missing
current, partial-index rejection of multiple current, invoker/search-path/ACLs,
three application roles, isolation guard, and two concurrent READ COMMITTED
sessions plus an external observer. Test SQL is embedded in the harness, not a
string-pattern oracle for the migration.

No local PostgreSQL executable was available (`psql` ENOENT; postgres/initdb/
pg_ctl absent from PATH; standard install directories absent). No Docker/socket,
service, installation or download was used. The first attempted engine run failed
in setup, with **zero SQL statements executed**. SQL syntax and all engine claims
remain unverified. The new CI workflow initializes a disposable cluster with
PostgreSQL 16 binaries already present on GitHub-hosted `ubuntu-24.04`. It uses
only synthetic data and TCP loopback, with no Unix sockets, Docker, system
service, package install, Supabase secrets or deployment. The test process gets
an empty environment except for explicit local settings; shutdown is scoped to
that cluster. Its execution must be verified on the final PR head by the
consolidation task. A green local mock suite is not approval of this SQL.
