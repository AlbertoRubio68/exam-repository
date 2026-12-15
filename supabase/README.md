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
- Content uses the existing private `exam-content` Storage bucket. Legacy
  initialization used `scripts/import-exam-content.mjs`; that write route is now
  disabled. The candidate update route only creates new JSON objects and verifies
  their SHA-256 by readback before requesting the proposed SQL promotion.

## Content import

The legacy JSON and PDF files remain under `content-source/` as versioned inputs.
The legacy importer is now **validation-only**: non-dry writes (including initial
imports) fail closed before dependency/content/network access, because its
separate current-clearing PATCH and version upsert cannot satisfy safe promotion.
Use `node scripts/import-exam-content.mjs --dry-run` for the existing validation
contract; it does not certify the separate pending legacy-topic reference audit.

A proposed backend-only update route, receipt ledger and migration are described in
[`docs/private-version-promotion.md`](../docs/private-version-promotion.md).
**PREPARED, NOT APPLIED / NOT APPROVED FOR OPERATION.** PostgreSQL engine execution
is pending the dedicated ephemeral CI job; mocks are not transactional evidence.
The offline candidate runner accepts a bounded, previously validated local plan:

```sh
node scripts/promote-private-content.mjs --plan local-plan.json
```

Only separately authorized future execution with `--apply` reads the service-role
key from the secure environment. It creates immutable JSON objects, reads/hashes
them, then requests one CAS batch promotion; it does not rewrite documents,
catalog or prices. Initialization and historical reactivation are not supported.
Never commit keys or execution plans containing private operational inputs.

The migration contains no content payloads, PDF bytes, hosted-project IDs, or
credentials.

## Stripe Test Edge Functions (AUTH-5)

The three functions are server-only and use Stripe's Test API through
`https://api.stripe.com/v1`:

- `create-checkout-session` requires a Supabase JWT and accepts only
  `{ "productCode": "..." }`. `STRIPE_PRODUCT_CATALOG` resolves that code to a
  Test Price ID and checkout mode on the server; the browser can never provide
  a price ID, amount, or redirect URL.
- `create-billing-portal-session` requires a JWT and an existing server-side
  Stripe customer. Stripe handles subscription cancellation in the hosted
  billing portal.
- `stripe-webhook` is public but accepts only events whose raw request body
  matches `Stripe-Signature` and `STRIPE_WEBHOOK_SECRET`. The database RPC
  `claim_stripe_webhook_event` atomically deduplicates deliveries before
  applying customer, subscription, and entitlement effects.

Configure these values as Supabase Edge Function secrets in the **Test**
project, never in Angular or Git:

```sh
supabase secrets set \
  APP_URL=https://test.example.invalid \
  STRIPE_SECRET_KEY=sk_test_... \
  STRIPE_WEBHOOK_SECRET=whsec_... \
  STRIPE_PRODUCT_CATALOG='{"mock-exam":{"priceId":"price_test_...","mode":"payment"},"premium":{"priceId":"price_test_...","mode":"subscription"}}'
```

For `premium`, the Test Price referenced by `STRIPE_PRODUCT_CATALOG` must be an
active recurring Price with currency `eur`, `unit_amount` `3000` (30,00 EUR),
interval `month`, and interval count `1`. The checkout Edge Function retrieves
that Price server-side and rejects any other currency, amount, or period before
creating a customer or Checkout Session. Checkout also explicitly disables
Adaptive Pricing so Stripe cannot localize the amount to USD. Update the secret
only through the Supabase project secret store; the Price ID itself is not a
credential and may be recorded as a non-sensitive deployment reference, but it
must not be committed to this repository.

Deploy and run the Deno tests with the Supabase CLI/runtime:

```sh
supabase functions deploy create-checkout-session
supabase functions deploy create-billing-portal-session
supabase functions deploy stripe-webhook --no-verify-jwt
supabase functions serve --env-file supabase/.env.test
npx --yes deno test --allow-env supabase/functions/_shared
```

The webhook endpoint must be configured in the Stripe **Test** Dashboard for
`checkout.session.completed`, `customer.subscription.updated`,
`customer.subscription.deleted`, and `invoice.payment_failed`. Never configure
this endpoint with live-mode keys or live products.
