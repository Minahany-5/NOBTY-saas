# Test report

Date: 24 December 2026 · Branch `arena/1bb3b805-nobty-saas` · Environment: local sandbox
(Next.js 16 production build, PostgreSQL via PGlite on a local socket) · **Not deployed.**

Everything below was executed in this session. Nothing is reported as passing that was not
run, and every gap is listed at the end.

## 1. Suites and results

| # | Suite | Command | Checks | Result |
|---|---|---|---|---|
| 1 | Types + route types | `npm run typecheck` | — | pass |
| 2 | Lint | `npm run lint` | — | pass, 0 problems |
| 3 | Production build | `npm run build` | — | pass |
| 4 | Secret scan | `npm run check-secrets` | — | pass |
| 5 | Redirect guards | `npm run test:redirects` | 46 | pass |
| 6 | SQL guards | `npm run test:sql` | 8 | pass |
| 7 | Queue estimator | `npm run test:queue` | 13 | pass |
| 8 | Queue lifecycle rules | `npm run test:lifecycle` | 22 | pass |
| 9 | Branch hours | `npm run test:branch` | 14 | pass |
| 10 | Subscription lifecycle | `npm run test:subscription` | 13 | pass |
| 11 | Payment arithmetic | `npm run test:payments` | 23 | pass |
| 11b | Finance input rules | `npm run test:finance-core` | 17 | pass |
| 11c | Number input (Arabic digits, comma decimals) | `npm run test:number-input` | 6 | pass |
| 12 | Queue integration (SQL) | `npm run test:queue-integration` | 6 + 1 skip | pass, 1 skip |
| 13 | Finance ledger (SQL) | `npm run test:finance-integration` | 20 | pass |

`npm run verify` runs 1–11 in order; it finished green on this branch.

## 2. What the new suites actually cover

**Queue lifecycle (22)** — every allowed and refused transition, the stale-action
protection (`expected` status), completing from `called`, starting straight from `waiting`,
transfer/re-price/assign on open tickets only, the 20-minute reopen window with its
boundary, no-show and cancelled reopening to `waiting`, unknown statuses refused, duplicate
ticket detection, the 3-call missed threshold, wait presentation as a number vs a range, and
closing a branch with customers waiting.

**Branch hours (14)** — clock read in the branch zone, inside/outside a normal day, closed
day, overnight window detected and evaluated on the right shift (23:30 and 01:00 cases),
after-closing, two zones giving different closing times for the same instant, the
closing-soon flag, and the "refuse a walk-in that cannot finish before closing" rule.

**Subscription lifecycle (13)** — missing subscription never locks out, trial warning,
paid period, grace window, expired blocks new business but keeps read access, cancelled
honours the paid period then expires, unknown stored status treated as payment due,
reconciliation only moves status, branch/staff limits, renewal extending from the period
end, and amount rounding.

**Payments (18)** — single charge, floating-point safety on 0.1 + 0.2, discount as an
adjustment, short payment outstanding, full and partial refunds, voided rows, per-method
totals, exact splitting across methods, refusing a split that does not add up, negative and
empty splits, balance/overpaid, drawer reconciliation balanced and short, collection rate.

**Queue integration (SQL, 6)** — run against PostgreSQL 17 (PGlite) with all six migrations:

1. the partial unique index rejects a second open ticket for the same customer (SQLSTATE 23505)
2. a conditional update on a stale status changes zero rows
3. `waiting → called` applies exactly once
4. the refused duplicate left exactly one open ticket behind
5. the ledger keeps a charge and a refund as two separate rows (150 / 150)
6. `queue_events` records the transition

**Skipped:** two simultaneous `SKIP LOCKED` claims need two live connections; the PGlite
test server serves one and resets the other. The check is written and skips explicitly. It
must be run against a real PostgreSQL (`ALLOW_REMOTE_DB=1` on a staging database) — until
then, concurrency is verified by construction and by the single-connection conditional-update
test, not by a live race.

## 3. Manual verification performed earlier on the deployed build

These were done in the previous phase against `dpl_8QKfKUppLkSzmwvRPCPpUtPpVJy2` and the
same code paths plus this phase's rules were exercised locally:

- Register → `/dashboard?welcome=1`.
- Walk-in joins through the real form (action id POSTs) → ticket #1, price 150 snapshot.
- Calling, starting and completing a ticket from the board → ticket `done`, revenue `EGP 249`
  after correcting one ticket to 99, "2 walk-ins · EGP 249".
- A ticket with no service refused (`invalid`).
- Per-address sign-in lockout: 12 attempts with a unique `X-Forwarded-For` each, 11th refused.
- `/api/qr?text=` refused, `/api/qr?path=` served; hardening headers present.

## 3b. Runtime verification of this phase's code (local, real HTTP)

Built with `next build`, started with `next start`, pointed at a local PostgreSQL 17 (PGlite)
with all six migrations, seeded through SQL, driven through the real forms.

Board flow (Call → Start → Complete) on a `waiting` ticket:

| Assertion | Result |
|---|---|
| All three POSTs accepted (200) | pass |
| `queue_entries.status` ends `done` | pass |
| `service_payments` gets one `charge` 150.00, expected 150.00, method cash | pass |
| `queue_events` records `call → start → complete` in order | pass |
| Customer credited exactly once (`visits` 0→1, `total_spent` 150.00) | pass |
| Board renders "Closed today" with the ticket and both correction buttons | pass |

Undo (reopen with reason `mistake`) on the closed ticket:

| Assertion | Result |
|---|---|
| Ticket returns to `serving` so staff can complete it again | pass |
| A `refund` 150.00 row is added; the original `charge` row is untouched | pass |
| Customer credit reversed (`visits` 1→0, `total_spent` 0.00, points 0) | pass |
| `queue_events` records `reopen` | pass |

Not exercised at runtime: two devices completing the same ticket (needs two connections),
notification delivery, and the dashboard revenue KPI text assertion.

## 3c. Priority 1 (financial management) — 25 December 2026

Everything below was executed against a production build (`next build` + `next start`)
backed by a real PostgreSQL 17 (PGlite) with all seven migrations applied, driven through
the real forms — no mocks, no stubbed actions.

**Unit — money arithmetic (`test:payments`, 23/23).** Partial payments, split payments that
count the quote once, discounts that lower what is owed, a discount recorded before the
payment, surcharges, refunds (full and partial), voided rows, per-method totals that ignore
discounts, served visits with no ledger row, legacy rows without a quote, bill ordering,
per-bill totals, split validation, drawer reconciliation and the collection rate.

**Unit — input rules (`test:finance-core`, 17/17).** Amount parsing (`150`, `150,50`,
`1 200`) and refusals (`0`, `-5`, `1.234`, `1e5`), over-payment, payment on a settled bill,
over-refund, discount larger than the bill, missing reasons, unknown method/kind, period key
resolution (including a week crossing a month boundary) and equality of the accepted
kind/method lists with the ledger's own.

**Integration — SQL (`test:finance-integration`, 20/20).** Migration 0006 applied; zero,
negative, unknown-kind and unknown-method rows refused by the constraints; a real split
(100 cash + 50 card + 30 cash against a 150 quote plus a 30 surcharge) settling to zero;
the engine's collected total equal to the SQL aggregate; a refund reducing collected while
staying reported; a void keeping the row, removing it from totals and reopening the balance;
two closes of the same drawer day kept as two statements; a close for an unknown business
refused; another tenant seeing none of these rows.

**Runtime — the screen (`/dashboard/finance`, 31/31).** Recorded 100 of 150 (KPI 100,
outstanding 350, "still owed 50"), split the rest 20 cash + 30 card (settled, 300 left),
discounted a second bill by 30 (expected 450 → 420) and paid 120 by InstaPay (settled),
refunded 50 (collected 220), waived 50 (expected 370), voided the refund (row still shown as
voided, collected back to 270, bill flagged as overpaid), closed the drawer balanced and then
10 short (both closes in the history, difference −10), exported both CSVs and checked the
TOTAL row equals the screen for expected, collected and outstanding, then verified that a
staff member sees no void action, no drawer form and no bill from another branch.

**Audit trail.** After the fix described below: 12 `finance.*` audit rows for that flow
(4 charges, 2 discounts, 1 refund, 1 void, 2 drawer closes), and the voided row kept its
reason in the note.

### Two defects found by these tests, both fixed

1. **A bill vanished when it was discounted before payment.** Any ledger row marked the bill
   as "already quoted", so a discount alone removed the debt from the list (expected total
   dropped by the bill). Fixed: a bill is quoted only when a live `charge` exists.
2. **Audit rows were silently lost inside transactions.** `logAudit` used the global client
   even inside a transaction; on a single-connection pool the write failed and was swallowed
   (4 rows for 7 payments). Fixed: `logAudit` accepts the transaction, and the trail is
   complete.

### Not covered in Priority 1

- No browser automation (Playwright); the flows were driven over HTTP with the real form
  payloads. Priority 3 is where browser tests belong.
- No receipt/invoice document and no payment gateway (money still moves outside the system).
- Shift-level drawers, tips and multi-currency are not modelled (documented in
  `FINANCIAL-RECONCILIATION.md`).

## 3d. Defect report — "adding a service does nothing" (25 December 2026)

**Report:** an owner repeatedly tried to add a service and it was never created.

**What was reproduced (production build, real form payloads, PostgreSQL):**

| Input | Before | After |
|---|---|---|
| Price `١٥٠` (Arabic-Indic digits), duration `٣٠` | rejected with the generic "check the values" | created, stored as `150.00`, 30 min |
| Price `150,50` | rejected, same generic message | created, stored as `150.50` |
| Price left as the browser's empty value (what a `type=number` field submits when it refuses the typed text) | **silently created with price 0.00** | refused with "Write the price as a number" |
| Duration blank / 0 | generic "check the values" | "Duration must be a whole number of minutes between 5 and 480" |
| Buffer left blank | generic error | accepted as 0 |
| Long description (>500) | generic error | "The description is too long (500 letters maximum)" |
| Any save by a **staff** account | silent redirect to `/dashboard`, nothing saved, no message | "Your account is a staff member…" and nothing written |

**Root cause:** the dialog used `<input type="number">`, which refuses Arabic-Indic digits and
comma decimals — the field then submits an empty string, the server coerced it to `0` or
failed a range check, and the only feedback was one generic sentence that also covered a
long description. Separately, `requireManager()` redirected staff mid-dialog, which looks
exactly like a broken save button.

**Fix:** `src/lib/number-input.ts` normalises the digits and separators people actually type
and validates range server-side; the three numeric fields are text inputs with
`inputMode` and a pattern; the action returns a specific error code per field, translated in
both languages; the dialog closes on success so the refreshed list is the confirmation; and
catalogue writes now answer "forbidden" instead of redirecting. `?new=service` opens the
dialog on load, which also made the form testable over HTTP.

**Evidence:** 10/10 runtime checks (create with Arabic digits, create with a comma decimal,
blank buffer, refusal of duration 0 and of a non-numeric price, staff refusal, list contents,
dialog closed by default) and 6/6 unit checks; the stored rows were read back from the
database to confirm the exact amounts (`150.00`, `150.50`, `80.00`, buffer `0`).

## 3e. Defect report — "I still cannot add a service": the booking wizard had no way forward (25 December 2026)

**Report:** a screenshot of **New appointment → 1 Service** showing only "Nothing here yet." and an
owner saying they cannot add a service.

**What the production data showed** (read-only queries against the live project, 25 Dec 2026):

| Business | Created | Services | Staff | `service.created` audit rows |
|---|---|---|---|---|
| `test` | 24 Dec 05:54 | 2 active | 2 | 1 (24 Dec 06:59) |
| `ioko` | 24 Dec 19:35 | **0** | 0 | **none** |
| `nobty-uwmh` | 25 Dec 15:46 | **0** | 0 | **none** |

Two conclusions: (a) the wizard was not showing a filtered-out list — those businesses genuinely
had no services, because the save never completed; (b) no `service.created` row exists for
either tenant, so every attempt died in validation on the deployed build, which is the defect in
§3d (production still runs the pre-fix commit). The wizard itself has **no** create-service
capability: it is a booking flow, so "Nothing here yet." was a dead end with no explanation and
no link to the catalogue.

**Fix (this commit):**

- The wizard's empty state is now a real message in both languages, and in dashboard mode it
  carries an **Add service** button that deep-links to `/dashboard/catalog?new=service`
  (which opens the dialog on load). Public `/b/[slug]` shows a customer-safe sentence instead
  of a dashboard link.
- The dead **Next** button is no longer rendered when there is nothing to choose.
- `/dashboard/appointments` shows an "add your first service" banner with the same link, and
  `?new=appointment` opens the booking dialog (useful for support links and for testing).
- The old duplicate "Nothing here yet." block at the bottom of the wizard was removed; it was
  the block the screenshot showed.

**Evidence — 8/8 runtime checks** (built app, real PostgreSQL, seeded tenant with a branch and
zero services):

| Check | Result |
|---|---|
| `/dashboard/appointments`, zero services → banner + link to the catalogue | pass |
| `?new=appointment` with zero services → wizard shows the explanation and the Add-service link | pass |
| Wizard renders no Next button with zero services | pass |
| `/b/empty-biz`, zero services → "No services published yet" (no dashboard link) | pass |
| Arabic business locale, zero services → `لا توجد خدمات منشورة بعد` | pass |
| Service with `is_active = false` is not listed and the empty state returns | pass |
| After the service exists: wizard lists it, Next returns, banner disappears | pass |
| After the service exists: public page lists it | pass |

Service *creation* over HTTP was verified separately in §3d (10/10 checks incl. Arabic-Indic
digits, comma decimals, refusals); this pass re-used those results and inserted the row directly
to isolate the rendering change.

**Still required for the user to see it:** a production deployment. The branch is committed but
production runs an older commit; no deploy happens without explicit approval.

## 4. Not covered (honest list)

| Area | Why | Consequence |
|---|---|---|
| Live concurrency race | single-connection test server | run on staging PostgreSQL |
| Browser E2E (Playwright) | no browser binaries in the sandbox | UI flows verified through HTTP + HTML assertions only |
| Accessibility (screen reader, keyboard traps) | no audit tooling run | unknown, assume issues |
| Mobile layout on real devices | not tested | unknown |
| Arabic RTL with mixed digits | not tested | possible layout defects |
| Notification delivery, retries, provider outage | no provider reachable from the sandbox | logic reviewed, not executed |
| Restore drill | no backup exists yet | RTO is a target, not a measurement |
| Load test at 100+ businesses | no staging cluster | see modelled figures in `SCALING-AND-COSTS.md` |
| Payment UI on a browser (click-through) | verified over HTTP + action submit only | review the screen with a real cashier before launch |

## 5. Test data isolation

All integration tests build their own tenant and roll back in a `finally` block; the
existing `scripts/e2e-crud.mjs` refuses to run against a remote database unless
`ALLOW_REMOTE_DB=1` is set explicitly. No test touches production data.
