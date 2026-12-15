# t_eac66f26 — validation evidence (local; PostgreSQL pending)

Candidate base: `9127148e6be402d2559139f450b24133edb36c0e`.
The six reviewed backend commits through `2804e07b3e6c91cda97ac2ecbf171f916afb8f5a` were cherry-picked onto the task branch. No `content-source/**` paths are present in the resulting diff. Pre-base HEAD is retained at `refs/backup/t_eac66f26-prebase`.

## Local command executed

- argv: `node --test --test-reporter=tap scripts/promote-exam-versions.test.mjs`
- cwd: repository root (`/opt/data/workspace/exam-repository/.worktrees/t_eac66f26`)
- exit: `0`
- TAP totals: 14 tests, 14 pass, 0 fail, 0 skipped, 0 todo.
- Scope: local Node/unit tests, including mocked transport; not PostgreSQL evidence.

`git diff --check 9127148e6be402d2559139f450b24133edb36c0e..HEAD` was clean before the workflow-only trigger adjustment. `node` syntax checks and the post-adjustment diff check are recorded in the handoff.

## PostgreSQL status: PENDING PR execution — not PASS

No `psql`, `postgres`, `initdb`, or `deno` executable is available locally. No SQL statements were run against PostgreSQL in this worktree. The GitHub Actions workflow is PR-only (`pull_request` paths for migrations and promotion scripts), uses `ubuntu-24.04` and the runner's PostgreSQL 16 binaries, and creates a disposable synthetic loopback cluster with no provider credentials. The integration harness `before` hook initializes the synthetic Supabase roles/auth schema and applies, in order, `20261110000000_auth_schema.sql`, `20261211000000_exam_version_promotion_v1.sql`, `20261213000000_exam_version_promotion_with_reset_v1.sql`, and `20261214000000_exam_attempt_version_barriers.sql` before the PostgreSQL tests execute. The barrier migration is therefore applied before the test cases that use its triggers.

The PR publisher's run URL/ID, head SHA, job logs, SQL execution evidence, and engine test totals remain unavailable until the authorized PR is opened. Do not treat the local mocked suite or workflow preparation as PostgreSQL acceptance.
