# Financial reconciliation

## The problem this replaces

Revenue used to be the price stored on the appointment or the ticket. One number cannot
express "quoted 150, received 100 today, 50 next week, then 20 off as an apology", and
editing it destroyed the evidence. The dashboard showed a figure that could not be
reconciled with a cash drawer.

## The model

`service_payments` is an append-only ledger. One row = one movement of money.

| Column | Meaning |
|---|---|
| `kind` | `charge` (money due/received for a service), `refund` (money returned), `adjustment` (a deliberate change to the expected amount, e.g. a discount) |
| `method` | `cash`, `card`, `instapay`, `wallet`, `other` — one method per row, so a split payment is several rows |
| `amount` | always positive; the sign comes from `kind` |
| `expected_amount` | what was quoted for this visit, so "should have collected" is knowable forever |
| `status` | `recorded` or `voided` (a mistake is voided, never deleted) |
| `appointment_id` / `queue_entry_id` | what the money is for |
| `recorded_by`, `recorded_at` | who took it and when |

Revenue is `sum(charge) − sum(refund) − sum(adjustment)`. **Nothing is ever updated.**

## What is implemented and tested

Status as of 25 December 2026 (branch `arena/1bb3b805-nobty-saas`, commit for Priority 1).

| Capability | Where | Evidence |
|---|---|---|
| Ledger table, constraints, indexes | `drizzle/0005`, `drizzle/0006` | 20/20 SQL integration checks |
| Money arithmetic: quotes, discounts, surcharges, refunds, splits, voids | `src/lib/payments-core.ts` | 23/23 unit checks |
| Input rules (amount parsing, over-payment, over-refund, discount ceiling, reasons) | `src/lib/finance-core.ts` | 17/17 unit checks |
| Payment recording, partial payments, mixed methods | `/dashboard/finance` + `src/actions/finance.ts` | 31/31 runtime HTTP checks |
| Discounts and additional charges | same, manager only | runtime checks |
| Full and partial refunds | same, manager only | runtime checks |
| Corrections with an audit trail (void, never edit) | `voidEntry` + `audit_logs` | void kept the row, removed it from totals, audit row written |
| Outstanding balances per bill | `summariseBills`, bill list | runtime check: 150 bill, 100 paid → "still owed 50" |
| Daily drawer reconciliation | `cash_reconciliations` + drawer panel | two closes of the same day kept separately (0 and −10) |
| Branch and employee reports | finance page tables | rendered from the same loader as the CSV |
| CSV export (ledger + bills with a TOTAL row) | `/api/export/finance` | CSV totals equal the screen to the piastre |
| Revenue KPI reads the ledger | `src/lib/metrics.ts` | falls back to legacy prices only when a month has no ledger rows |

**Bugs found and fixed while building this (both were real):**

1. A discount recorded *before* the payment made the whole bill disappear from the
   outstanding list, because any ledger row was treated as "already quoted". Now a bill is
   quoted only when a live `charge` exists; quotes come from the visit snapshot otherwise.
2. `logAudit` used the global connection even when called inside a transaction. With a
   single-connection pool the audit row silently failed (4 audit rows for 7 payments). It
   now accepts the transaction, and the trail is complete (12 rows for the same flow).

## What is still missing

| Gap | Impact | Next step |
|---|---|---|
| No printed/emailed receipt | A customer walks out with nothing | Render from the ledger rows of one bill, send through the notification queue |
| No gateway (card/InstaPay capture) | Every electronic payment is recorded by hand | Provider decision + webhook; the ledger already models the result |
| No shifts (cashier A vs cashier B) | A drawer is per branch-day, not per person | Add `shift` to `cash_reconciliations` |
| Tips and service charge | Not modelled separately | A distinct `kind` with its own report line |
| Multi-currency | One currency per business | Deliberately out of scope until a customer needs it |
| Refund of a subscription payment | Platform billing, not business money | Priority 2 |
| Voided rows are never hard-deleted | Correct for audit, needs a retention policy | Decide retention (e.g. 7 years) in the launch checklist |

**Honest status:** the finance surface is now real — a manager can record a partial
payment, split it, discount it, refund it, void a mistake, close the drawer and export the
file, and every number comes from one ledger. It is not a payment processor: money still
moves outside the platform and is recorded here.

## Refund versus discount (the rule that trips people up)

- A **refund** returns money. It lowers `collected` and does **not** change `expected`, so
  the bill shows the fee as still owed. That is deliberate: money going back is not the same
  decision as waiving the fee.
- A **discount** (`adjustment`) waives revenue. It lowers `expected`.
- A goodwill refund that also waives the fee is therefore **two rows**: a refund and a
  discount. The UI offers both on the same bill, and both need a reason.

This keeps "how much did we refund?" and "how much did we give away?" as separate,
answerable questions — which is exactly what a monthly review needs.

## Rules the business can rely on

1. `expected` and `collected` are separate numbers and are reported separately.
2. A discount lowers expected; it does not rewrite a past sale.
3. A partial payment leaves `outstanding`; a rounding drift is impossible (minor units).
4. A refund is a row, so "how much did we refund in November" is a query, not a guess.
5. A voided row stops counting but stays visible.
6. Historical prices are preserved on the row and on the appointment/ticket snapshot.

## Day-end procedure

1. Open **Money** for the branch, period *Today*.
2. Count the cash. The drawer panel shows what the ledger says; enter the counted amount.
3. A non-zero difference is recorded with a note and is visible in the drawer history —
   that is the number a manager has to explain the next morning.
4. Close any bill that still shows money owed: record the payment, a discount, or leave it
   open on purpose (a customer paying next visit) — the debt stays on the list either way.
5. Export the ledger CSV if the accountant wants it; it carries a TOTAL row for checking.

## Time zones and periods

Day boundaries use the branch time zone (`branches.timezone`, default `Africa/Cairo`), not
the server clock. A month is the business month in that zone; the export endpoint
(`/api/export/appointments`) already takes an explicit `month` key.

## Rounding and currency

All arithmetic is in minor units (piastres) and rounded once at the boundary. Multi-currency
is not supported: a business has one currency, and mixing currencies in a ledger row is
refused by design (there is one `currency` column, defaulted from the business).
