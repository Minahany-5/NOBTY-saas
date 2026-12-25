# Production readiness — NOBTY

Date: 24 December 2026 · Branch `arena/1bb3b805-nobty-saas` · Live: `https://nobty-seven.vercel.app`
Last production deployment: `dpl_APxqnqbrMK5VxozSSoQdQE3DUYFK` (commit `7c9c013`).
**Nothing in this document has been deployed.** All work below sits on the branch and
was verified in an isolated environment (`npm run verify`, local PGlite/PostgreSQL).

## 1. How this assessment was produced

- Read every route handler, server action, shared library and the database schema
  (88 TypeScript files, 21 tables).
- Ran the existing suite plus the new suites written in this phase.
- Checked the live deployment and the live database for the facts that only they can
  answer (response times, table sizes, connection limit, plan limits).
- Anything that could not be verified is marked **UNVERIFIED** rather than assumed.

## 2. Gap analysis

### P0 — launch blockers

| # | Gap | Evidence | Status |
|---|-----|----------|--------|
| P0-1 | Queue transitions were unguarded (`startServiceAction` updated by id only, `callNextAction` was a non-atomic read-then-write) | `src/actions/queue.ts` before this branch | **Implemented** — pure rule set + conditional update + `SKIP LOCKED` + `queue_events`; tested |
| P0-2 | Duplicate walk-in tickets for the same customer were possible | no uniqueness rule, no idempotency in `joinQueueAction` | **Implemented** — application check + partial unique index; tested against PostgreSQL |
| P0-3 | Revenue was a mutable number on the row: no way to express partial payment, discount, refund or correction | `appointments.price`, `queue_entries.price`, `monthStats()` | **Implemented** — append-only ledger, payment screen (`/dashboard/finance`), splits, discounts, surcharges, refunds, voids, drawer closes, branch/employee reports, CSV exports; `monthStats()` reads the ledger with a legacy fallback. 23 + 17 unit, 20 SQL integration, 31 runtime checks |
| P0-4 | Subscription expiry was never evaluated: nothing reads `current_period_end`, nothing sets `past_due` | `grep currentPeriodEnd` → only writes | **Implemented (rules + opt-in gate)** — `subscription-core.ts`, `SUBSCRIPTION_ENFORCEMENT=on` is **not** set anywhere yet; a nightly reconciliation endpoint is still missing |
| P0-5 | Notification delivery ceiling is Gmail SMTP (~500 messages/day for the whole platform) | `EMAIL_TRANSPORT=smtp`, production env | **Not implemented** — needs a transactional provider decision (see blockers) |
| P0-6 | No backup is taken anywhere; Supabase free tier has no point-in-time recovery | plan + no cron for backups | **Not implemented** — documented in `BACKUP-AND-RECOVERY.md`, requires the owner to enable Supabase Pro or schedule `pg_dump` |
| P0-7 | Legal documents (terms, privacy, refund policy) do not exist | repository | **Not implemented** — needs professional review in Egypt |

### P1 — high priority

| # | Gap | Status |
|---|-----|--------|
| P1-1 | Branches had no "exceptional day" or holiday model; booking only checks weekly hours | **Not implemented** (design in `BUSINESS-RULES.md`) |
| P1-2 | Booking slot generation does not support overnight shifts (a 18:00–02:00 branch offers nothing) | **Partially implemented** — `branch-hours-core.ts` understands overnight for *walk-ins*; slot generation in `lib/booking.ts` still loops `open → close` |
| P1-3 | Dashboard revenue still derives from rows, not from the ledger | **Implemented** — `monthStats()` sums the ledger (`collected`, `expected`, `outstanding`) and only falls back to the price columns for a month with no ledger rows |
| P1-4 | No UI to record a payment, split a payment, or issue a refund | **Not implemented** |
| P1-5 | Late-arrival policy for appointments (grace window before no-show) | **Partial** — queue has requeue; appointments have no automatic no-show |
| P1-6 | Rate limiting is per serverless instance (except sign-in lockout, which is shared) | **Accepted**, documented in `SECURITY-AUDIT.md` |
| P1-7 | No end-of-day drawer reconciliation screen | **Not implemented** — `reconcileDrawer()` exists and is tested, no UI |

### P2 — medium priority

- TV display and board refresh at 8s / display page polling: works, but each screen is a steady invocation cost.
- Notification retry: `notifications` has `attempts`/`next_attempt_at`, but there is no manual "resend" button and no per-business delivery report.
- Staff onboarding flow is a form, not a guided checklist.
- Accessibility: no audit has been run; keyboard paths exist but are untested with a screen reader.
- Arabic RTL: implemented; mixed-direction strings (phone numbers inside Arabic text) are untested on real devices.

### P3 — future

- Per-branch service catalog (services are business-wide today; price per branch is not modelled).
- Customer self-service rescheduling window is fixed by business config, not per service.
- Multi-currency (one currency per business today).
- Offline operation: **not implemented and not claimed**.

## 3. What is verified by tests

| Suite | Command | Result (this branch) |
|---|---|---|
| Redirect guards | `npm run test:redirects` | all checks passed |
| SQL guards | `npm run test:sql` | 8 checks passed |
| Queue estimator | `npm run test:queue` | 13 checks passed |
| Queue lifecycle rules | `npm run test:lifecycle` | 22/22 |
| Branch hours | `npm run test:branch` | 14/14 |
| Subscription lifecycle | `npm run test:subscription` | 13/13 |
| Payment arithmetic | `npm run test:payments` | 18/18 |
| Queue integration (PostgreSQL) | `npm run test:queue-integration` | 6/6, 1 skipped (needs two connections) |
| Build, types, lint | `npm run verify` | green |

## 4. Known limitations

- The ledger is written but, for months before this change, the KPI falls back to the price
  columns; both are labelled in the analytics hint.
- Overnight shifts are understood by the walk-in guard but not by booking slot generation (P1-2).
- No holiday calendar (P1-1).
- Subscription enforcement is off until someone sets `SUBSCRIPTION_ENFORCEMENT=on`.
- Notifications depend on Gmail SMTP; there is no provider failover.
- Every operational number in `SCALING-AND-COSTS.md` is either **measured** (labelled) or an **estimate** (labelled); none are vendor benchmarks.

## 5. Manual configuration required before launch

1. `SUBSCRIPTION_ENFORCEMENT=on` once the owner accepts the expiry policy.
2. A transactional email provider with its own domain (or a provider allowing a verified
   single sender) to replace Gmail SMTP.
3. Supabase Pro (or a scheduled `pg_dump` to off-platform storage) for backups.
4. `DATABASE_URL` on the pooler port (6543) if the connection count ever approaches 60.
5. Legal review of the policies in `COMMERCIAL-LAUNCH-CHECKLIST.md`.

## 6. Launch blockers (must be closed before taking paying customers)

1. **P0-4** enforcement decision + nightly reconciliation endpoint.
2. **P0-5** email provider (a platform that cannot email a confirmation is not sellable).
3. **P0-6** backups and a *tested* restore.
4. **P0-7** terms, privacy policy and refund policy.
5. ~~**P1-3** one source of truth for revenue~~ — done in Priority 1 (see `FINANCIAL-RECONCILIATION.md`);
   now the remaining finance gap is receipts/invoices, not reconciliation.

## 7. Recommended next steps, in order

1. Switch dashboard revenue to the ledger, keep the legacy numbers as a fallback for
   historical rows, and add a reconciliation panel (`summarise` is ready).
2. Add payment capture UI (full, partial, split, refund) on top of `service_payments`.
3. Add the holiday/exceptional-day model and overnight slot generation.
4. Add `/api/cron/subscriptions` using `reconcileStatus`, then enable enforcement.
5. Run a restore drill and record the numbers in `BACKUP-AND-RECOVERY.md`.
6. Independent penetration test using the checklist in `COMMERCIAL-LAUNCH-CHECKLIST.md`.

## Shipping Priority 1 (financial management) — procedure, not a deployment

Nothing was deployed. When the owner approves, the order matters:

1. **Back up first** (`BACKUP-AND-RECOVERY.md`). `pg_dump` immediately before the migration.
2. **Run the migration**: `npm run db:migrate` with the production `DATABASE_URL`.
   `0006_finance_interfaces.sql` is additive: it adds a table and widens one CHECK
   constraint on `service_payments`. It deletes nothing and rewrites no row. The CHECK
   re-validation scans `service_payments`, which is tiny today (single-digit rows).
3. **Deploy the code** (the app reads `cash_reconciliations` and the `surcharge` kind, so
   code first would 500 on the Money page).
4. **Verify after deploy**: open `/dashboard/finance`, confirm the three KPI numbers match
   `select coalesce(sum(case when kind='charge' then amount when kind='refund' then -amount else 0 end),0)
   from service_payments where status='recorded' and business_id = ...`, then record a 1 EGP
   test payment on a test bill and void it.
5. **No new environment variables are required.** Nothing about the finance screens reads a
   secret or a feature flag; there is no switch to forget.

Rollback: revert the deployment (previous Vercel build). The migration does not need to be
reversed because it only adds — the older code ignores both the new table and the new kind.
