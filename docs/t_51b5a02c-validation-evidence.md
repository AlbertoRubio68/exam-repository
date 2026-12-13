# t_51b5a02c validation evidence (local, sanitized)

Base commit: `9127148e6be402d2559139f450b24133edb36c0e`  
Candidate before this change: `0f4165bdb8e12299e7d96f58b5c7c61f38fbe67a`  
Worktree: `/opt/data/workspace/exam-repository/.worktrees/t_51b5a02c`  
Branch: `wt/t_51b5a02c`

## Executed locally

- `argv`: `node --test --test-reporter=tap scripts/promote-exam-versions.test.mjs`
- `cwd`: `/opt/data/workspace/exam-repository/.worktrees/t_51b5a02c`
- `exit code`: `0`
- Results: 14 tests, 14 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo; suites 0.
- Sanitized TAP log: `/opt/data/profiles/developer/cache/scratch/t_51b5a02c-node-tests-final.log`; SHA-256 `41d38261afb6c0a3e56fc72a646aadff3c45333cf60f84ba942ae42f6b3239e6` (read back and verified in the session).
- `argv`: `node --check scripts/promote-exam-versions.pg.integration.mjs`; exit `0`.
- `argv`: `git diff --check`; exit `0` before the final commit.
- Test warnings: none observed.

## GAP — real database and Edge Function checks not executed

The deterministic SQL tests are prepared in `scripts/promote-exam-versions.pg.integration.mjs`, including submit rollback after an injected status-update failure, reset-vs-submit outcomes, stale activity rejection, and privilege/function configuration assertions. They are **not a PASS**: `psql`, `postgres`, and `deno` were not available from `PATH`, and no database URL was supplied. No SQL, Supabase, remote database, migration, or production operation was run. The real-engine scenarios remain unverified and require the isolated PostgreSQL environment; no mock is presented as proof of atomicity.

The local Node suite is the pre-existing promotion client unit suite; it does not exercise the new SQL or Deno handler at runtime. No PR/API or remote repository state was queried because the task remains in its local-only phase.
