# Security audit — 24 December 2026

Scope: the whole application in this repository (routes, server actions, database
access, headers, mail, queue/booking flows) plus the real deployment
(`nobty-seven.vercel.app`) and the real database (Supabase `banemcacwqvxfjfnjbse`,
PostgreSQL 17.12, eu-central-1).

Method: read every route handler and action, grepped for the usual defect classes
(`sql.raw`, `dangerouslySetInnerHTML`, ids taken from `formData`/`searchParams`),
then reproduced the suspicious paths against a local build of the same commit and
against production.

## Findings, by severity

| # | Severity | Finding | Evidence | Status |
|---|----------|---------|----------|--------|
| 1 | High | `/api/qr` rendered a QR for any `text` parameter — anyone could make this domain print a QR leading to their own site (phishing artefact on a trusted host) and burn CPU for free | `src/app/api/qr/route.ts` (old `raw = url.searchParams.get("text")`) | Fixed: only `path` matching `^/(b\|q\|booking\|track\|display)/[A-Za-z0-9_-]{1,80}$`; arbitrary `text`, `//host`, spaces → `400` |
| 2 | High | `/api/health` returned the raw driver error to any caller (`detail`), which names hosts, users and sometimes the connection string | `src/app/api/health/route.ts` | Fixed: `detail` requires `?token=` equal to `CRON_SECRET`; otherwise `hidden — pass the operator token to see it` |
| 3 | High | Login had only a per-instance in-memory limiter; a distributed guess or a second lambda instance bypassed it | `src/lib/rate-limit.ts` (module `Map`), `src/actions/auth.ts` | Fixed: failed sign-ins are written to `audit_logs` (`auth.login_failed`) and the address is locked for 15 minutes after 10 failures. Verified: 12 attempts, 11th returns `rate` with a unique `X-Forwarded-For` per request (so the memory limiter cannot be the one firing) |
| 4 | Medium | A stolen session could brute-force the current password on the change-password form, and the change did not sign other devices out | `changePasswordAction` | Fixed: 5 tries/minute per user; other sessions are deleted in the same transaction |
| 5 | Medium | Resend-verification had no limit, so a signed-in user could drain the SMTP quota | `resendVerificationAction` | Fixed: 3 per 10 minutes per user, `?verification=throttled` |
| 6 | Medium | Framing and CSP were only sent when `DENY_FRAMING`/Vercel was present; nothing else constrained plugins, `<base>` or cross-origin form posts | `next.config.ts` | Fixed: `Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`, `Cross-Origin-Opener-Policy`, `X-Permitted-Cross-Domain-Policies`. Verified on `/b/<slug>` |
| 7 | Medium | Every function ran in `iad1` while the database sits in `eu-central-1`: every query paid a transatlantic round trip | `vercel.json` had no `regions` | Fixed: `regions: ["fra1"]`. Health latency went from **679–691 ms** to **80 ms** cold, **3 ms** warm |
| 8 | Medium | Queue polling every 5 s per waiting customer is the project's biggest cost and DoS surface; polling is unauthenticated by design (the ticket token is the credential) | `src/components/public-flows.tsx`, `/api/queue/[token]` | Fixed: 10 s poll + `public, s-maxage=5, stale-while-revalidate=25`, so most polls are a CDN hit |
| 9 | Low | `DATABASE_POOL_MAX` × number of fluid instances must stay under the database's `max_connections` (**60** on this project; the pooler allows 200). If the pool is raised, instances can exhaust connections | `src/db/index.ts`, Supabase `max_connections` | Open — operational. Keep `DATABASE_POOL_MAX` small (1–3) or use the pooler URL (port 6543) |
| 10 | Low | Rate limiting stays per instance for `/api/availability` (120/min), `/api/assistant`, register (6/min), booking (6/2 min), queue join (4/min) | `src/lib/rate-limit.ts` | Accepted: these are abuse brakes, not integrity controls; the queues they guard are idempotent or cheap |
| 11 | Low | The app connects to PostgreSQL as the owner, so row-level security does not constrain it — tenant isolation rests on `businessId` filters | `0001_rls_and_guards.sql`, every action | Accepted, documented: RLS protects any future direct/anon access; application code is the control |
| 12 | Low | Supabase free tier has no point-in-time recovery | plan | Open — take a `pg_dump` before migrations |
| 13 | Low | No custom domain, so mail comes from a shared SMTP identity; customer mail can land in spam | env | Open — accepted by the owner |

## Checks that came back clean

- No `sql.raw`, no string-built SQL: every query is parameterised through Drizzle.
- No `dangerouslySetInnerHTML`; the only HTML built by hand is the health page, and it escapes values.
- Tenant ids never come from the request: `businessId` always comes from the session
  (`requireAuthContext`), and row ids are re-checked against that tenant before a write.
- Every `/dashboard/*` and `/admin/*` page inherits a layout guard (`requireAuthContext`,
  `requireSuperAdmin`); none is unguarded.
- Session cookie is `httpOnly`, `SameSite=Lax`, `Secure` in production, and hashed in the
  database (`sha256`), so a database leak does not hand out sessions.
- Password reset invalidates all sessions; reset/verify tokens are single-use and hashed.
- Server actions are POST-only and Next verifies `Origin`/`Host`, which together with
  `SameSite=Lax` blocks cross-site form posts.
- WhatsApp and Resend webhooks verify HMAC signatures with a constant-time compare;
  `/api/demo-login` requires `SEED_DEMO_DATA=true` **and** a non-production build.
- `/api/export/appointments` requires a session and filters by `businessId`.
- Secrets are environment variables only; `npm run check-secrets` passes and nothing is
  committed.
