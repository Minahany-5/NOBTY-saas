# NOBTY

Multi-tenant SaaS for barbershops, salons, spas, clinics and service centres: online booking with
double-booking prevention, a QR live queue, CRM with loyalty, staff & branches, analytics, an AI
assistant, email + WhatsApp notifications, manual subscriptions (InstaPay / wallet / bank transfer)
and a super-admin console. **English + Arabic (RTL), light & dark.**

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · PostgreSQL + Drizzle ORM ·
`pg` · `qrcode` · `lucide-react` · server actions · `zod`.

**Market:** Egypt first (EGP, `Africa/Cairo`, Arabic), then international (per-business currency & timezone).

---

## Quick start

```bash
npm install
cp .env.example .env          # fill DATABASE_URL, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD, CRON_SECRET
node scripts/migrate.mjs      # applies drizzle/*.sql in order
npm run dev                   # http://localhost:3000
```

Plans, platform settings and the super admin are created on first start. Set `SEED_DEMO_DATA=true`
for a demo tenant (`/b/the-cut`, `/q/the-cut`) and a one-click login at `/api/demo-login` —
**never enable this in production**.

### Checks

```bash
npx next typegen && npm run typecheck
npm run lint
npm run build
node scripts/check-secrets.mjs
node scripts/preflight.mjs     # production env check — names only, never values
```

### End-to-end CRUD / roles / isolation

```bash
npx next start -p 3100 &
BASE_URL=http://127.0.0.1:3100 node scripts/e2e-crud.mjs
```

The script refuses to run against a remote database. It registers two businesses and proves that
one cannot read or mutate the other's data.

---

## What is inside

| Area | Highlights |
| --- | --- |
| **Auth** | Own email/password auth (scrypt + per-user salt), HttpOnly session cookies (hash stored only), email verification, password reset, super-admin bootstrap |
| **Booking** | Public page per business (`/b/[slug]`), real slot calculation per staff/branch, transactional double-booking guard + DB exclusion constraint, reschedule/cancel with a cancellation window (`/booking/[token]`) |
| **Live queue** | QR → `/q/[slug]` join, live tracking `/track/[token]`, staff board `/dashboard/queue`, TV display `/display/[slug]` |
| **CRM & loyalty** | Customer profiles, visit history, spend, loyalty points |
| **Staff & branches** | Commission %, services per staff, branch opening hours, branch-scoped members |
| **Analytics** | Month KPIs, per-day chart, top services/staff, CSV export, AI assistant (`/api/assistant`) |
| **Notifications** | Retrying outbox (backoff 1/5/30/120 min, 5 attempts), Resend email, Meta WhatsApp, Resend + Meta webhooks |
| **Billing** | Free/Pro/Business plans, monthly/yearly, manual transfer submission, super-admin verification |
| **Admin** | Businesses, payments, plans, platform settings, integration status, suspend/activate |
| **i18n & theme** | Full EN/AR dictionaries, RTL shell, per-business timezone/currency, light/dark |

### Architecture in one paragraph

Every request resolves the tenant from the **session's membership**, never from a URL or body
parameter, so a member of tenant A cannot read tenant B by changing an id. Mutations are server
actions that re-check the role (owner/manager/staff) and plan limits. Booking writes take a
`pg_advisory_xact_lock` per business/staff pair and re-check overlap inside the transaction; a
Postgres exclusion constraint is the final backstop. Notifications are written to an outbox table and
delivered after the response is flushed (`after()`), drained by cron with conditional claims so two
instances never double-send. RLS is enabled with **no policies** on every tenant table — a
deny-by-default backstop for Supabase's anon role.

More: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md),
[`docs/DEPLOY.ar.md`](docs/DEPLOY.ar.md) (Arabic deploy guide), [`HANDOFF.md`](HANDOFF.md).

---

## Environment

All secrets are server environment variables read at request time by `src/lib/env.ts`
(`server-only`, never inlined, never `NEXT_PUBLIC_`). Required in production:

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | Supabase **transaction pooler** URL, copied from Project Settings → Database. The host carries a cluster number (`aws-0-…` or `aws-1-…`) that is specific to the project — guessing it yields `(ENOTFOUND) tenant/user postgres.<ref> not found`. TLS is decided in `src/db/index.ts`; `sslmode` in the URL is ignored there. |
| `APP_URL` | Public https address; links are never built from the request Host header |
| `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` | Created on first start; 12+ characters |
| `CRON_SECRET` | `openssl rand -base64 32`, bearer token for `/api/cron/notifications` |

Optional: `DATABASE_POOL_MAX` (use 3 on serverless), `EMAIL_*`/`RESEND_*`, `WHATSAPP_*`, `AI_*`.
See [`.env.example`](.env.example) for the annotated list.

## Reminders on Vercel

The included `vercel.json` cron runs **once a day** (Hobby plan). For timely reminders point an
external cron (e.g. cron-job.org, every 5–10 min) at `/api/cron/notifications` with
`Authorization: Bearer $CRON_SECRET`.

## Legal

`/privacy` and `/terms` are **drafts** and need a lawyer's review before launch.
