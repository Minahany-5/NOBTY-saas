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

- The table, its constraints (`kind`, `method`, `status`, `amount > 0`) and indexes — migration `0005`.
- `src/lib/payments-core.ts`: `summarise`, `splitPayment`, `balance`, `reconcileDrawer`,
  `collectionRate`, `signedMinor` — 18 unit checks (`npm run test:payments`).
- A `charge` row is written when a queue ticket closes as served, and when an appointment
  is completed, carrying the snapshot price.
- A `refund` row is written when a closed ticket is reopened inside the correction window,
  so the reversal is visible instead of a silent edit.

## What is not implemented yet

| Gap | Impact | Next step |
|---|---|---|
| Dashboard/report KPIs still read `appointments.price` + `queue_entries.price` | Two sources of truth while both exist | Read the ledger, keep legacy rows as a fallback (`count = 0` → legacy) |
| No payment capture UI (method, partial, split, refund) | `method` is always `cash` today | A "record payment" panel on the ticket and appointment screens |
| No end-of-day drawer screen | `reconcileDrawer` is tested but unreachable from the product | A daily close page per branch |
| No invoice/receipt document | Customers get no receipt | PDF/email receipt from the ledger |

**Honest status:** the *engine* for accurate money exists and is tested; the *product
surface* is not finished. Until P1-3 is done, reports can disagree with the ledger.

## Rules the business can rely on

1. `expected` and `collected` are separate numbers and are reported separately.
2. A discount lowers expected; it does not rewrite a past sale.
3. A partial payment leaves `outstanding`; a rounding drift is impossible (minor units).
4. A refund is a row, so "how much did we refund in November" is a query, not a guess.
5. A voided row stops counting but stays visible.
6. Historical prices are preserved on the row and on the appointment/ticket snapshot.

## Day-end procedure (manual, until a screen exists)

1. Open the database reports (admin) and take `summarise()` for the branch and day.
2. Count the drawer, compare with `byMethod.cash` — the difference is the number a
   manager must be able to explain.
3. Any correction is a new `adjustment`/`refund` row with a note; never an edit.

## Time zones and periods

Day boundaries use the branch time zone (`branches.timezone`, default `Africa/Cairo`), not
the server clock. A month is the business month in that zone; the export endpoint
(`/api/export/appointments`) already takes an explicit `month` key.

## Rounding and currency

All arithmetic is in minor units (piastres) and rounded once at the boundary. Multi-currency
is not supported: a business has one currency, and mixing currencies in a ledger row is
refused by design (there is one `currency` column, defaulted from the business).
