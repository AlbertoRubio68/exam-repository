# T1 private untimed Edge contract — local candidate

`POST /functions/v1/t1-pilot`, Supabase bearer token, JSON. `requireUser` uses `auth.getUser`; only that user ID is passed to the fixed `public.t1_pilot(uuid,jsonb)` RPC. Neither a body `userId` nor any client-supplied path, key of correction or bank ID selects server resources. Responses: `{data: ...}`, `Cache-Control: no-store`. SQL errors use `{error: "CODE"}` from the allowlist in `functions/t1-pilot/errors.ts`; unexpected errors become `INTERNAL_ERROR` (500). Method, authentication and JSON parsing errors follow the shared HTTP handler.

## Requests (fields in addition to `action`)

- `availability`: `mode` (`exam` or `study`), `size` (10, 20, 30 or 50). Returns `total`, `unseen`, `possibleSizes`, `needsConsent`, `availabilityRevision` only. Fixed topic: `tema-1-general`.
- `start_exam` / `start_study`: `size`, `availabilityRevision` from that learner/mode/size, `allowSeen` (boolean), `idempotencyKey` (fresh UUID). `AVAILABILITY_CHANGED` requires re-query and renewed confirmation when applicable. `CONSENT_REQUIRED` or `INSUFFICIENT_QUESTIONS` creates nothing. Unseen identities first, no duplicates. Both starts return the initial `{attemptId, presentationId, mode, size, deadline: null, status: "in_progress", revision: 0, questions: [{ordinal, prompt, options}]}`. No global IDs, keys or feedback. Fetching does not mark seen.
- `view`: `attemptId`, `ordinal` (1..size), `presentationId` (required UUID from start/restore). Acknowledge actual presentation, not prefetch. Returns one question with `selectedOption` and nullable `firstCheck`. Retry does not advance first-seen time. The server cannot prove human observation.
- `save`: `attemptId`, `ordinal`, `selectedOption` (integer 0..3 or explicit null to clear), expected `revision`, `idempotencyKey` (UUID). Returns `{revision}`. Stale writes: `REVISION_CONFLICT`.
- `check`: study only, same fields as save except no UUID required. Null uses an existing answer or fails with `ANSWER_REQUIRED`. The first check writes answer, immutable feedback and revision together. Returns `{revision, correct}`. Same choice and original/current revision returns the first receipt, not another increment. Different choice or new save on that ordinal: `ANSWER_LOCKED`.
- `restore`: `attemptId`. Current status/revision and ordered questions with saved choices and prior checks. Use this after a lost acknowledgement to obtain current state, not the initial start projection.
- `submit`: `attemptId` only. Uses persisted answers; one result per attempt acts as the completion receipt. Returns `attemptId`, `completedAt`, `correct`, `incorrect`, `blank`, `checked` (during practice), `gradedAtClose` (answered but not previously checked) and `score` (null in study). No final batch. `latest`: `mode`; same summary or null.
- `guide`: `attemptId` only. After ownership and `pilot_access` checks, returns `{path: "guides/guia-estudi-agentrural.pdf", guideVersion}` only for a `study` attempt in progress or a retained closed attempt. An active `exam` attempt fails with `GUIDE_UNAVAILABLE` (409); another user's attempt fails with `ATTEMPT_NOT_FOUND`; a superseded closed attempt keeps the retention `{processed:true, detailAvailable:false}` response. The Edge function signs `path` with `SIGNED_PDF_URL_TTL_SECONDS` and returns `{url, expiresAt}` only when the RPC succeeds; it never signs a path rejected by the RPC.

Question projections always include `correctOption`, `explanation` and `reference`. They are `null` until the RC3 window opens: `a.status='submitted'` (retained detail), or `a.mode='study'` after a valid `firstCheck` (`study_checks.correct is not null`). The snapshot columns are copied by `pin_question()` alongside `bank_version`, `guide_version`, `prompt`, `options` and `correct_option`.

**Hosted deployment note:** the previous migration transfers ownership of `public.t1_pilot(uuid,jsonb)` to `t1_executor`. If the hosted `postgres` role cannot replace a function it no longer owns, run `grant t1_executor to postgres;` before applying `20261216000000_t1_guide_references.sql`. Do not add that grant blindly to local clusters.

## Transaction and privacy boundaries

On insert or update, `exam_private.questions.options` must be a JSON array of exactly four strings in presentation order. Invalid JSON shapes or element types fail with SQLSTATE `23514` (`questions_options_check`) before selection; SQL NULL remains a NOT NULL violation (`23502`). The entire statement, including the bank generation change, rolls back. This structural check does not assess the wording of the strings.

Only `service_role` among API roles may execute the RPC. `exam_private` is not an API schema. The RPC runs as `t1_executor` (no login or BYPASSRLS), with explicit grants; the constant guard columns permit row locking without permission to change eligibility. At PostgreSQL READ COMMITTED, a single `pilot_access` row locked for update serializes every operation for that learner, including latest, history across modes, revocation and retries. This is the pilot entitlement, not an official-exam purchase. Access and ownership failures return `PILOT_ACCESS_REQUIRED` / `ATTEMPT_NOT_FOUND`. One learner and operation per RPC transaction.

A bank generation row locked for share during selection conflicts with the before-statement trigger on question edits. Availability binds that generation, guide reference, user, mode, size and counts (seen history is additive). Selection snapshots identity, generation, guide reference if configured, ordinal, prompt, option order and key. Scoring uses only that snapshot and the pinned `untimed-v1` policy. A generation is a local revision, not proof of publication, guide provenance or equivalence with Storage.

Start/save keys are scoped to actor and action. The v1 SHA-256 fingerprint covers canonical operation parameters; reusing a key with changed parameters yields `IDEMPOTENCY_CONFLICT`. Receipts store only identity, fingerprint and accepted revision, not DTOs. Authorization precedes replay. Only active and retained attempts allow detail. On successful close the maximum `(effective manual close time under lock, immutable attempt UUID)` wins per learner/topic/mode in the same transaction. No pointer changes on start or rollback. Superseded attempts return only `{processed:true, detailAvailable:false}` on restore and matched replay, including after regrant. Logical replacement does not erase private rows or reset minimal seen history. No physical purge, indefinite retention policy, backup lifecycle or timed job is defined here.

## Local verification recipe

These two **unreleased** T1 migrations replace the local drafts based on `63913f59fb7f10563e63b04dd0982bc3e9dff1b0`. Apply from scratch, not as an upgrade to a database with those migration IDs. Requires PostgreSQL 17 with pgcrypto and pgTAP available, a fresh cluster with no existing `t1_executor`, and a local administrator able to create and transfer ownership to the restricted role. From the repository root, on an isolated Unix socket only:

```sh
export PGHOST=$(mktemp -d "$PWD/.t1.XXXXXX") PGUSER=postgres PGDATABASE=postgres
initdb -U postgres -D "$PGHOST/data" --locale=C -E UTF8 -A trust
pg_ctl -D "$PGHOST/data" -l "$PGHOST/log" -o "-k $PGHOST -h ''" start
trap 'pg_ctl -D "$PGHOST/data" -m fast stop' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key,email text,aud text,role text,encrypted_password text,email_confirmed_at timestamptz,created_at timestamptz,updated_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql as $$select (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid$$;
grant usage on schema auth to authenticated,anon;
create extension pgtap;
SQL
for f in supabase/migrations/*.sql; do psql -X -1 -v ON_ERROR_STOP=1 -f "$f" || exit 1; done
psql -XqAt -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql -f supabase/tests/t1_untimed_test.sql -f supabase/tests/t1_study_api_test.sql
# Inspect TAP plans and every result: psql alone does not fail on 'not ok'.
createdb -T postgres t1_concurrency
PGDATABASE=t1_concurrency python3 supabase/tests/t1_concurrency.py
npx --offline deno check --cached-only supabase/functions/t1-pilot/index.ts
npx --offline deno test --cached-only --allow-env supabase/functions
npx --offline deno lint supabase/functions/t1-pilot
npx --offline deno fmt --check supabase/functions/t1-pilot
git diff --check
```

The SQL suites roll back. The concurrency test **commits synthetic data in the disposable clone**. Local evidence: PostgreSQL 17.12, RLS 18/18, untimed 24/24, integrated RPC assertion block passed, Deno 23/23 plus type, lint and format checks. Exact candidate SHA and race results are in the Kanban handoff. This tests SQL and local units only. Real Edge HTTP/JWT/Auth, cross-account isolation through the API, hosted roles/configuration, full legacy regression and production compatibility remain unverified gates. No real bank or guide, remote service, UI or deployment is involved.
