# Supabase backend

This directory contains the reproducible database foundation for AUTH-1. The
migration creates the public schema described in
[`docs/RFC-AUTH-0-firebase-supabase-stripe.md`](../docs/RFC-AUTH-0-firebase-supabase-stripe.md):
profiles, public catalog metadata, version metadata, entitlements, Stripe
records, and server-owned exam attempts.

## Local workflow

Install the [Supabase CLI](https://supabase.com/docs/guides/cli) outside this
repository, then run from the repository root:

```sh
supabase start
supabase db reset
supabase test db
```

`supabase db reset` applies every file under `supabase/migrations/` to a fresh
local database. `supabase test db` runs `supabase/tests/rls_test.sql` with the
`anon` and `authenticated` roles. The test fixture is transactional and rolls
back at the end, so it does not create data in a linked project.

A hosted project can be checked without committing credentials:

```sh
supabase link --project-ref "$SUPABASE_PROJECT_REF"
supabase db push --dry-run
```

Use the Supabase CLI login/session or a local environment variable for the
project reference. Never put `SUPABASE_ACCESS_TOKEN`, an anon key, a
`service_role` key, Stripe secrets, or webhook secrets in this repository.

## Authorization contract

- `exam_catalog` exposes only `available = true` metadata to `anon` and
  `authenticated`.
- `exam_versions` is entitlement-gated for `authenticated`; `anon` has no
  access. Client grants intentionally omit `content_path` and `pdf_path`.
- Profiles, entitlements, attempts, and answers are owner-scoped. Attempts and
  answers are server-owned and are written by Edge Functions with
  `service_role` after authorization.
- Stripe customers, subscriptions, and webhook events have no client grants.
- The `exam-content` Storage bucket is deliberately **not** created here. AUTH-4
  will create it as a private bucket when content is imported.

The migration contains no content payloads, PDF bytes, hosted-project IDs, or
credentials.
