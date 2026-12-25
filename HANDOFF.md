# NOBTY — handoff

_Last updated: 2026-12-24_

Multi-tenant SaaS for barbershops, salons, spas and clinics: online booking with double-booking
prevention, QR live queue, CRM + loyalty, staff and branches, analytics, AI assistant, email and
WhatsApp notifications, manual subscription billing, a super-admin console, and a bilingual
EN/AR interface with RTL and light/dark themes.

---

### Branch routing for QR walk-ins (2026-12-24)

`joinQueueAction` used to leave `branch_id` empty, and the board filters tickets
by the manager's branch — so a QR walk-in was invisible to branch staff. A ticket
now takes the chosen branch, else the chosen staff member's branch, else the only
active branch. When a business has several branches the join form requires a
branch (and the action rejects a ticket without one) so nothing is routed nowhere.

### Pricing a walk-in and hardening the edges (2026-12-24)

- The join form now requires a service whenever the business offers any, and
  `joinQueueAction` rejects a ticket without one — a ticket with no service has
  no price, and a ticket with no price never reaches revenue.
- The queue board shows the recorded amount under every open ticket; the amount
  can be corrected until the ticket is closed (`setTicketPriceAction`, audited as
  `queue.price_updated`). Once a ticket is `done` the amount is part of the books
  and editing stops.
- Ticket polling went from 5 s to 10 s and `/api/queue/[token]` answers with
  `s-maxage=5`, so most polls are CDN hits instead of function invocations.
- `/api/qr` accepts only a same-site path (`/b|/q|/booking|/track|/display/...`);
  the old `text` parameter made the domain a QR factory for arbitrary URLs.
- `/api/health` hides driver error text unless the caller passes `CRON_SECRET`.
- Failed sign-ins are counted per address in `audit_logs` and locked out for
  15 minutes after 10 failures — a shared-state limit, because the in-memory
  limiter only sees one instance. Password changes sign other devices out.
- `vercel.json` pins functions to `fra1`, next to the database in
  `eu-central-1`; every query used to cross the Atlantic from `iad1`.

## Where things stand

| Item | State |
| --- | --- |
| `npm run typecheck` | pass (0 errors) |
| `npm run lint` | pass (0 problems) |
| `npm run build` | pass (35 routes) |
| `scripts/check-secrets.mjs` | pass |
| Database | Supabase project `banemcacwqvxfjfnjbse` (eu-central-1), 19 tables, RLS enabled on all |
| Migrations | `0000` schema + `0001` RLS/guards applied and recorded in `_nobty_migrations` |
| Double-booking guard | verified against the live DB — overlapping insert rejected with `23P01` |
| Vercel project | `nobty` (`prj_3ftlT4iBoNZtlYZXYh3fOsLAyKCn`); production `dpl_9spkQZ66esAXK9zACEcsgsrRmLC1` READY + promoted |
| Cron | Vercel cron registered: `/api/cron/notifications` at `0 6 * * *` |
| Public URL | **https://nobty-seven.vercel.app** — open to the public |
| `/api/health` | **ok** — database `up`, ~0.7 s cold |
| Deployment protection | disabled (was blocking every `*.vercel.app` URL) |
| Email / WhatsApp / AI | code complete, **no provider keys configured** |

## Verified against the live deployment

- `GET /api/health?html=1` → `Database: up`.
- A temporary tenant created through SQL rendered at `/b/<slug>` (booking wizard) and
  `/display/<slug>` (queue board), then 404'd after deletion — the app reads the real database.
- `/`, `/login`, `/register`, `/privacy`, `/terms` render without errors.
- Overlapping insert for the same staff member rejected by Postgres (`23P01`) against the
  production database; the two tenants used the same clock slot without colliding; deleting a
  business cascaded to its branches, staff, services, customers and appointments.
- The app's own bootstrap ran against production: 3 subscription plans, 3 platform settings and
  the `super_admin` account were written by the deployment, then read back through SQL.
- `/dashboard` and `/admin` redirect unauthenticated visitors to `/login?next=…`.
- `scripts/check-secrets.mjs` and `scripts/preflight.mjs` run clean.
- Post-login routing: `npm run test:redirects` (30 checks) plus local HTTP checks — `/dashboard`,
  `/admin` and `/onboarding` answer `307 → /login?next=…` when signed out, `/login?next=/b/<slug>`
  drops the `next` field, and `/login?next=/dashboard/appointments` keeps it.

Not exercised over HTTP: authenticated server-action submits (register, create booking, call the
next ticket). They are typechecked and their database effects were proven by SQL, but nobody has
clicked them in a browser yet — do that first in a real session.

## First sign-in

`SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` from the Vercel project env create the platform
owner on first render. Change the password from `/dashboard/settings` right after the first
login, and rotate the value in Vercel at the same time.

## Repo

- Branch under review: `arena/1bb3b805-nobty-saas` (pushed to GitHub).
- `main` is untouched; merge when the checks below are green.
- Never commit `.env*` (only `.env.example`), `node_modules`, `.next`, `*.tsbuildinfo`.

## Environment variables

Production values live in Vercel → Project → Settings → Environment Variables (Production
only). Names and meaning are in `README.md` and `docs/INTEGRATIONS.md`. Nothing secret belongs
in this file, in the repo, or in Preview environments.

Required: `DATABASE_URL`, `APP_URL`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, `CRON_SECRET`.
Recommended: `DATABASE_POOL_MAX=3`, `DENY_FRAMING=1`, `NOTIFICATION_SCHEDULER=1`.
Optional: `RESEND_*`, `WHATSAPP_*`, `AI_*`.

## Open work

1. **Set a real domain** (`nobty-seven.vercel.app` is the placeholder in `APP_URL`) and
   regenerate printed QR codes afterwards. Redeploy after changing `APP_URL`: env vars are
   bound at deploy time.
2. **Wire an external scheduler** to `POST /api/cron/notifications` every 5–10 minutes with
   `Authorization: Bearer $CRON_SECRET` (Vercel Hobby cron runs once a day only).
3. **Provider keys**: Resend (email + webhook), Meta WhatsApp Cloud API (token, templates,
   webhook, app secret), one AI provider. Until then messages stay `queued` by design.
4. **Legal review** of `/privacy` and `/terms` — both are drafts.
5. **First run**: the Free/Pro/Business plans and the super-admin account seed themselves on the
   first authenticated request (`src/lib/boot.ts`); just sign in and onboard the first business.
6. Optional: move the two `analytics_events`-based reports to materialised views once a tenant
   passes ~100k appointments.

## Verification runbook

```bash
npm run verify                                   # typecheck + lint + build + secret scan
node scripts/preflight.mjs                       # env sanity, prints names only
DATABASE_URL=... node scripts/migrate.mjs        # idempotent
DATABASE_URL=... ALLOW_REMOTE_DB=1 npm run e2e   # two tenants, isolation, overlap guard
curl -s https://<domain>/api/health              # {"ok":true,...}
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $CRON_SECRET" \
  https://<domain>/api/cron/notifications        # 200; without the header 401
```

`scripts/e2e-crud.mjs` needs a reachable Postgres. It refuses a remote database unless
`ALLOW_REMOTE_DB=1` is set, because it deletes the tenants it creates.

## Outbound email

`RESEND_API_KEY` is configured in production. `sendAuthEmail` sends verification and reset mail
inline (email-only drain) instead of waiting for the cron. `EMAIL_FROM` is still the Resend testing
sender, which only reaches the account owner's mailbox — verify a domain and set `EMAIL_FROM` before
onboarding real businesses. With no key at all, `/forgot-password` shows an honest notice instead of
promising a link that never arrives.

## Registration / dashboard SQL trap (fixed)

A brand-new business used to land on the generic error page right after sign-up. The writes were
fine — user, business, membership, branch, subscription and session all committed — and the failure
was the **redirect target**: `monthStats()` grouped by a parameterised expression

```sql
select to_char(starts_at at time zone $1, 'YYYY-MM-DD'), count(*)
group by to_char(starts_at at time zone $2, 'YYYY-MM-DD')
```

Drizzle binds a separate placeholder per occurrence, so Postgres cannot match the SELECT and GROUP
BY expressions and rejects the query with SQLSTATE 42803 ("column must appear in the GROUP BY
clause"). Only `/dashboard` and `/dashboard/analytics` call it, and until a business existed nobody
had rendered them — the bug stayed hidden until the first owner signed up.

Fixed by bucketing the day in a subquery (`bookings_by_day`) and grouping by the plain `day` column.
`npm run test:sql` (part of `npm run verify`) now fails the build if a parameterised expression
comes back into any `GROUP BY`.

## Walk-ins, revenue and the calendar

Revenue used to come from completed appointments only, so a customer served through the QR queue
never appeared in the numbers — the shop looked poorer than it was, and the customer's visits /
loyalty never moved. `queue_entries` now snapshots `price` and `duration_minutes` when the ticket is
created (migration `0002_queue_walkin_pricing.sql`), `completeQueueAction` counts the visit and the
spend the same way `completeAppointment` does, and `monthStats()` reports the walk-in share
(`walkInRevenue`, `walkIns`) inside `revenueMonth`.

The wait estimate was `people ahead × 12 minutes`, which ignored bookings entirely: a walk-in could
be promised "your turn now" while a confirmed appointment held the chair. `src/lib/queue-estimate.ts`
now simulates the timeline — tickets ahead first, then any pending/confirmed booking that overlaps
the walk-in's window pushes them to the end of it (bookings always win). The estimate is used when a
ticket is created, when the front desk re-numbers the line, on the customer's tracking page and in
`/api/queue/[token]` (which also returns `bookedAhead`). The queue board lists the next two hours of
bookings so "call next" is never a blind decision.

Appointments still cannot overlap each other for the same staff member: that is enforced in the
database by the `appointments_no_staff_overlap` exclusion constraint. Queue tickets are outside that
constraint by design — a walk-in has no reserved slot, so the ordering is modelled instead of
blocked. Pure maths is unit tested by `npm run test:queue` (13 checks, part of `npm run verify`).

## Post-login routing

`src/lib/redirects.ts` owns the rules: platform admins → `/admin`, business members →
`/dashboard`, accounts with no business → `/onboarding`, and a `?next=` value is honoured only
when it is a signed-in path. Public links (`/b/…`, `/q/…`, `/display/…`, `/booking/…`,
`/track/…`) are never valid post-login targets — that is what sent people to a 404 on the demo
tenant `/b/the-cut`. The marketing page links the demo tenant only when `SEED_DEMO_DATA=true`
(`src/lib/showcase.ts`), so production never advertises a business that was not seeded. Public
booking routes are unchanged.

## Design decisions worth keeping

- Tenancy is a `business_id` column plus RLS with no policies; every query is scoped in SQL,
  never filtered in JS. Public routes resolve a tenant by slug or token, never by id.
- Booking safety is belt and braces: advisory lock inside the transaction, plus a GiST exclusion
  constraint as a backstop, plus a re-check that ignores cancelled rows.
- `db` and the pool are lazy Proxies so `next build` never opens a socket.
- Server actions carry all authorisation; components are dumb. Anything with a rule lives in
  `src/lib`.
- Links are built from `APP_URL`, never from the `Host` header.
- Billing is manual by design: proof upload, super-admin approval, no card data anywhere.
- A `"use server"` module may only export async functions — keep helpers out of `src/actions`.
- **The Supabase pooler host carries a cluster number.** This project is on
  `aws-1-eu-central-1.pooler.supabase.com`; `aws-0-…` answers
  `(ENOTFOUND) tenant/user postgres.<ref> not found`. Always copy the URL from the dashboard.
- **`pg` lets the URL's `sslmode` override the `ssl` option.** `src/db/index.ts` therefore strips
  the TLS query parameters (`sslmode=require` on this pooler fails with
  `SELF_SIGNED_CERT_IN_CHAIN`) and decides TLS itself; `sslmode=verify-full` opts into
  certificate verification.

## Map

```
src/app        routes: marketing, /b/[slug], /booking/[token], /q/[slug], /track, /display,
               /dashboard/*, /admin/*, /api/*
src/actions    server actions (auth, booking, catalog, crm, queue, billing, admin, settings)
src/lib        booking, notify, ai, metrics, tenant, session, security, rate-limit, time,
               format, i18n, audit, boot
src/db         schema.ts (20 tables), index.ts (lazy pool)
drizzle        SQL migrations (0000 schema, 0001 RLS + guards)
scripts        migrate, e2e-crud, check-secrets, preflight
docs           ARCHITECTURE.md, INTEGRATIONS.md, DEPLOY.ar.md
```

See `README.md` for the quick start and `docs/ARCHITECTURE.md` for the layer rules.
