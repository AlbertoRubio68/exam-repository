# T1 private untimed Edge contract (draft local)

Base URL: Supabase Edge Functions `/functions/v1/t1-pilot`; `POST`, bearer Supabase access token, JSON. Every operation authenticates with `auth.getUser`, then verifies active `exam_private.pilot_access`; browser roles receive no private-schema access. Responses are `{"data":...}` and use `Cache-Control: no-store`.

- `start_exam`: `{action:"start_exam",size:10|20|30|50,allowSeen:boolean}`; returns ordered prompts/options, attempt/presentation identifiers and deadline `null` (never the answer key).
- `start_study`: same shape; returns ordered question IDs, per-attempt `presentationId`, deadline `null` (fetch prompt/options via `view`).
- `view`: `{action:"view",attemptId,ordinal,presentationId}`; returns one prompt/options and any immutable prior check. Must use the presentation identifier returned by start/restore.
- `save`: `{action:"save",attemptId,ordinal,selectedOption:0..3|null,revision:int}`; returns next revision. Stale revision conflicts.
- `check`: `{action:"check",attemptId,ordinal,selectedOption:0..3|null}`; returns only correctness; first check wins and cannot be overwritten.
- `restore`: `{action:"restore",attemptId}`; returns ordered content, responses, revision, presentation ID and nullable deadline.
- `submit`: `{action:"submit",attemptId}`; returns server-calculated counts/score and is idempotent.
- `latest`: `{action:"latest",mode:"exam"|"study"}`; returns latest completed result for authenticated user, Tema 1 general and mode; prior history remains stored.

This is a local implementation contract, not evidence of deployment or managed Supabase acceptance. No autonomous purge/retention, backup, signed URL or cron behavior is specified. Access requires the operator-provisioned pilot-access row; no real user or bank content is included.
