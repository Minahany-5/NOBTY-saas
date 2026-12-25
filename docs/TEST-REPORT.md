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
| 11 | Payment arithmetic | `npm run test:payments` | 18 | pass |
| 12 | Queue integration (SQL) | `npm run test:queue-integration` | 6 + 1 skip | pass, 1 skip |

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
| Payment UI | not implemented | ledger engine only |

## 5. Test data isolation

All integration tests build their own tenant and roll back in a `finally` block; the
existing `scripts/e2e-crud.mjs` refuses to run against a remote database unless
`ALLOW_REMOTE_DB=1` is set explicitly. No test touches production data.
