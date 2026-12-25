# Architecture

NOBTY is a single Next.js 16 application (App Router, React 19, TypeScript) backed by one
Postgres database. Every surface — marketing, public booking, staff dashboard, super-admin
console — ships from the same deployment.

```
Browser ──► Next.js (server components + server actions) ──► Drizzle ORM ──► Postgres
                    │
                    ├── /api/health            liveness + DB probe
                    ├── /api/availability      slot search (public)
                    ├── /api/qr                QR PNG generation
                    ├── /api/assistant         AI copilot (rate limited)
                    ├── /api/queue/[token]     queue state (public)
                    ├── /api/export/appointments  CSV export (tenant scoped)
                    ├── /api/cron/notifications   bearer-protected scheduler
                    └── /api/webhooks/{resend,whatsapp}  delivery callbacks
```

## Layers

| Layer | Location | Responsibility |
| --- | --- | --- |
| Routes | `src/app/**` | Server components render; server actions mutate. No business rules in components. |
| Actions | `src/actions/**` | `"use server"` entry points: validate input (zod), resolve the session, enforce role, call libs, `revalidatePath`, audit. |
| Libraries | `src/lib/**` | Pure-ish domain logic: `booking`, `notify`, `ai`, `metrics`, `tenant`, `session`, `security`, `rate-limit`, `time`, `i18n`. |
| Data | `src/db/**` | Drizzle schema (20 tables) and a lazily initialised pool. |
| UI | `src/components/**` | Presentational + client interactivity. |

Rules of the road:

- A server action is the only place that knows the current user. It resolves the session,
  then the tenant, then authorises the operation.
- Anything that touches money, availability or notifications is decided in `src/lib`, so the
  same rules serve the dashboard, the public booking flow and the cron job.
- `src/db/index.ts` exports lazy Proxies. Importing `db` never opens a socket, which keeps
  `next build` and static analysis working without a database.

## Multi-tenancy

Tenancy is a column, not a schema or a database: every tenant table carries `business_id`.

1. `requireAuthContext()` (`src/lib/tenant.ts`) loads the session user, then their
   `business_members` row, `business`, `subscription` and `plan`.
2. Every query is written with `eq(table.businessId, ctx.business.id)` in the `where` clause —
   including updates and deletes.
3. Public surfaces (`/b/[slug]`, `/booking/[token]`, `/q/[slug]`, `/track/[token]`,
   `/display/[slug]`) resolve a tenant by slug or by an unguessable token, never by id, and
   re-scope every query to the tenant they resolved.
4. The database is defence in depth: `drizzle/0001_rls_and_guards.sql` enables RLS with no
   policies on all 19 tenant tables and revokes `anon` / `authenticated` grants. The app
   connects as the table owner, so it is unaffected; anything reaching Postgres through the
   Supabase anon key gets nothing.

Roles: `owner`, `manager`, `staff` (`business_members.role`) plus a platform-level
`users.role = 'super_admin'` for `/admin`.

## Booking integrity

Double booking is prevented twice over:

- **In the transaction** — `createBooking()` takes `pg_advisory_xact_lock(hashtext(businessId:staffId))`,
  re-checks the overlapping window (`ends_at > start AND starts_at < end`, ignoring cancelled
  rows) and inserts. Concurrent requests for the same staff member serialise.
- **In the schema** — `appointments_no_staff_overlap` is a GiST exclusion constraint on
  `(staff_id =, tstzrange(starts_at, ends_at) &&)` restricted to `status in ('pending','confirmed')`.
  The migration installs `btree_gist` when the server allows it and skips the constraint
  otherwise, so a plain Postgres box still migrates cleanly.

Availability search (`src/lib/booking.ts`) works from branch hours, staff ↔ service links,
existing appointments and the business's `slot_interval_minutes`, and always applies the
service buffer.

## Sessions and security

- Passwords: scrypt (`src/lib/security.ts`), never logged, never returned.
- Sessions: random 32-byte token stored as SHA-256 in `sessions`, delivered in an
  `httpOnly`, `sameSite=lax`, `secure` cookie. Sliding expiry with `last_seen_at`.
- Server actions are treated as public endpoints: every one re-checks the session and role.
- `APP_URL` (never the `Host` header) builds links, so token URLs cannot be poisoned.
- Rate limiting covers login, registration, public booking, queue joins and the AI assistant.
- `CRON_SECRET` is compared with a timing-safe equality; the cron route answers 503 until it
  is configured.
- `DENY_FRAMING=1` adds `X-Frame-Options: DENY` and a CSP frame-ancestors directive.

## Where a signed-in user lands

`src/lib/redirects.ts` is the single source of truth, used by the login action, the login and
register pages, and `requireUser`:

- `homeFor({ role, hasBusiness })` — `super_admin` → `/admin`, a member of a business →
  `/dashboard`, an account with no business → `/onboarding`.
- `safeNextPath(value)` — accepts a same-origin path only when it belongs to the signed-in app.
  It rejects absolute and protocol-relative URLs, backslash tricks, control characters, the auth
  pages, `/api`, `/onboarding`, and everything public (`/b/…`, `/q/…`, `/display/…`,
  `/booking/…`, `/track/…`). A booking link never needs a session, so bouncing someone to one
  after sign-in is always wrong.
- `loginDestination(subject, next)` — a valid `next` wins, otherwise `homeFor`.

Public booking routes themselves are untouched: `/b/[slug]`, `/booking/[token]`, `/q/[slug]`,
`/track/[token]` and `/display/[slug]` stay anonymous. The marketing page only advertises the
demo tenant when `SEED_DEMO_DATA=true`, so production never links to a showcase business that
was not seeded. `npm run test:redirects` covers all of these rules.

## Localisation

`src/lib/i18n.ts` holds one dictionary keyed by message id, with `en` and `ar` values, plus
`t(locale, key, vars)` for interpolation and `statusLabel(locale, status)` for enum labels.
RTL is handled by `<html dir>` from the business/user locale. Numbers, dates and currency go
through `src/lib/format.ts` and `src/lib/time.ts` (IANA timezone aware, using the business
timezone, not the server's).

## Runtime topology

- **Database** — Supabase Postgres. The app connects through the transaction pooler
  (`:6543`) with `DATABASE_POOL_MAX=3`, because every serverless instance is its own client.
- **Hosting** — Vercel, `iad1`. Route handlers that must never be cached export
  `dynamic = "force-dynamic"`; the cron handler sets `maxDuration = 60`.
- **Scheduler** — `vercel.json` declares a daily cron. On Hobby that is the maximum
  frequency, so reminders are late unless an external scheduler calls the same endpoint every
  5–10 minutes with `Authorization: Bearer $CRON_SECRET`.

## Deliberate limits

- Billing is manual (InstaPay / wallet / bank transfer with proof upload and super-admin
  approval). No card processing, no webhook-driven renewals.
- Email and WhatsApp are fire-and-forget outbox rows. Without provider keys the rows stay
  `queued` and the UI shows the copy that *would* have been sent.
- Analytics are first-party counters in `analytics_events`, not a third-party tracker.

## Metrics and the dashboard

`src/lib/metrics.ts` is the only place monthly numbers are computed; `/dashboard`,
`/dashboard/analytics` and the assistant API all consume it. Grouping by a computed date bucket
must happen over a subquery column, never over an expression that contains parameters: Postgres
rejects `GROUP BY to_char(col at time zone $2, …)` when the SELECT list uses `$1`, because the two
expressions are not provably identical (SQLSTATE 42803). See `scripts/test-sql-guards.mjs`.

## Walk-ins versus bookings

An appointment reserves a chair at a fixed time (guarded by `appointments_no_staff_overlap`).
A queue ticket does not — it is a claim on "the next free chair". The two therefore meet in one
place only: the wait estimate. `estimateQueueStart()` (pure, in `src/lib/queue-estimate-core.ts`)
puts the tickets ahead first and then pushes the walk-in past any booking that overlaps its window,
so booked customers always keep their slot and the walk-in is told the truth. Revenue counts both
sources: appointments by `starts_at`, walk-ins by `completed_at`, both against the price snapshot
stored on the row.

## Security posture

- Every dashboard and admin route is guarded by its layout (`requireAuthContext`,
  `requireSuperAdmin`); object access is always filtered by `businessId`.
- Server actions receive no ids from the client that they trust: the tenant comes
  from the session, and a row id is re-checked against that tenant before a write.
- Rate limits are per instance (`src/lib/rate-limit.ts`); the sign-in lockout is
  shared state on purpose (`audit_logs`, action `auth.login_failed`).
- Response headers deny framing, plugins, `<base>` rewriting and cross-origin
  form posts; webhooks verify HMAC signatures with a constant-time compare.
- `queues` polling is cached at the edge for five seconds, which is what keeps a
  free-tier deployment inside its invocation budget.

## Measured capacity (24 December 2026)

Row costs measured against the real schema with indexes (`pg_total_relation_size`
delta over 3,000 rows each): appointments 418 B, queue tickets 300 B, customers
259 B, notifications 319 B, audit rows 210 B. One customer visit (booking or
walk-in + customer + reminder + audit row) therefore costs about 1.2 kB, and a
business doing 60 visits a day writes roughly 2.2 MB a month (26 MB a year).

Single-process load probe against the production build (20 concurrent clients,
local PostgreSQL): `/api/queue/<token>` 182 req/s (p50 93 ms, p95 158 ms),
`/b/<slug>` 90 req/s (p50 215 ms), `/display/<slug>` 103 req/s (p50 81 ms).

Meters that actually bind on the current plans: Supabase free 500 MB storage and
60 direct connections; Vercel Hobby 1M invocations, 4 active CPU-hours and
360 GB-hours a month. See `docs/SECURITY-AUDIT.md` for the audit itself.
