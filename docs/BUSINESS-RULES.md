# Business rules

Every rule below is either configurable by the business or fixed in code; the table says
which, and where. "Fixed" rules are the ones that protect correctness (money, ordering,
tenant isolation) and are deliberately not exposed.

## Appointments

| Rule | Value | Where | Configurable |
|---|---|---|---|
| Working hours per branch | `open_time`, `close_time` | `branches` | yes |
| Weekly closed days | `working_days` (ISO 1–7) | `branches` | yes |
| Slot granularity | `slot_interval_minutes` (default 15, min 5) | `businesses` | yes |
| Service duration and buffer | `duration_minutes`, `buffer_minutes` | `services` | yes |
| Earliest bookable slot | now + 15 minutes | `lib/booking.ts` | fixed |
| Cancellation window | `cancellation_window_minutes` (default 120) | `businesses` | yes |
| Double booking of one employee | refused by overlap check | `lib/booking.ts` | fixed |
| Two customers, one slot, two employees | allowed | `lib/booking.ts` | fixed |
| Booking outside opening hours | refused (slot not offered) | `lib/booking.ts` | fixed |
| Overnight shift (close < open) | **not supported by slot generation yet** (P1-2); walk-in guard does support it | `lib/booking.ts` / `branch-hours-core.ts` | — |
| Public holidays / exceptional days | **not modelled yet** (P1-1) | — | — |
| Price at booking time | snapshot on the appointment; later price changes never rewrite it | `appointments.price` | fixed |
| Service discontinued after booking | appointment keeps its snapshot; the service disappears from the join/book form | `services.is_active` | yes |
| Duplicate appointment | no uniqueness rule; the same customer may hold several appointments (intentional) | — | fixed |
| No-show policy | staff decision; no automatic window yet (P1-5) | — | — |

## Queue

| Rule | Value | Where | Configurable |
|---|---|---|---|
| Ticket numbering | per business, monotonic, reset never | `queue_entries.ticket_number` + advisory lock | fixed |
| Ticket per customer | exactly one open ticket per customer per business | partial unique index | fixed |
| Wait estimate | simulated over active staff and pending bookings | `lib/queue-estimate-core.ts` | fixed |
| Shown as a range | when uncertain or ≥4 waiting | `presentWait()` | fixed |
| Ticket handed out while closed | refused (`booking.error.closed`) | `canTakeTicket()` | fixed |
| Ticket too close to closing | refused when closing sooner than the service lasts | `canTakeTicket()` | fixed |
| Correction window | 20 minutes after closing | `CORRECTION_WINDOW_MINUTES` | fixed |
| Calls before "missed" | 3 | `MAX_CALLS_BEFORE_MISSED` | fixed |

## Money

| Rule | Value | Where | Configurable |
|---|---|---|---|
| Currency | one per business (`EGP` default) | `businesses.currency` | yes |
| Rounding | minor units, rounded once | `lib/payments-core.ts` | fixed |
| Editing a quoted amount | allowed while the ticket is open | `setTicketPriceAction` | fixed |
| Editing after closing | refused; use an adjustment or refund row | `service_payments` | fixed |
| Ledger rows | appended, never updated; mistakes are voided | `service_payments` | fixed |
| Expected vs collected | separate figures from the same rows | `summarise()` | fixed |

## Subscription and limits

| Rule | Value | Where | Configurable |
|---|---|---|---|
| Trial length | 30 days from signup | `lib/boot.ts` | fixed |
| Grace after period end | 7 days | `GRACE_DAYS` | fixed |
| Expiry effect | refuses new bookings and new walk-in tickets; **never deletes or hides data** | `subscription-core.ts` | via `SUBSCRIPTION_ENFORCEMENT` |
| Branch limit | `subscription_plans.max_branches` (default 1) | plan | yes (admin) |
| Staff limit | `subscription_plans.max_staff` (default 3) | plan | yes (admin) |
| Downgrade behaviour | existing branches/staff are kept; adding more is refused | `checkLimit()` | fixed |

## Multi-tenant and branches

| Rule | Value |
|---|---|
| Tenant scope | every query filters by `business_id` from the session, never from the request |
| Branch scope | a member with `branch_id` only sees and acts on that branch |
| Walk-in routing | chosen branch → staff's branch → the only branch; otherwise the join form asks |
| Employee in several branches | modelled as staff rows with `branch_id`; a staff member cannot work two branches at once |
| Business suspension | `businesses.is_active = false` hides public pages and blocks new bookings |

## What the business must decide (not code)

1. Whether expiry should block new bookings (`SUBSCRIPTION_ENFORCEMENT`).
2. Refund policy: who can refund, and whether refunds need the owner.
3. Whether a no-show can be requeued by any employee or only a manager.
4. Whether the queue accepts walk-ins in the last 30 minutes of the day.

## Money (Priority 1)

1. **Nothing is edited.** A mistake is *voided* (the row stays, struck through, with a
   reason) and the correct entry is appended. A void does not delete the visit.
2. **Expected and collected are different questions.** `expected` = quote + extra charges −
   discounts; `collected` = payments − refunds; the difference per bill is what the customer
   still owes (or has overpaid).
3. **A payment can never exceed what is owed on that bill**, so a double tap on a phone
   cannot charge twice. A partial payment is normal and leaves the rest owed.
4. **A split payment is two rows** (cash + card) and must add up exactly to what was owed.
5. **A discount lowers what is owed; a refund returns money.** A goodwill refund that also
   waives the fee is two rows, and both need a reason.
6. **Refunds, discounts, extra charges, voids and drawer closes are manager actions.**
   Staff may record money they took.
7. **A drawer close is a statement, not a setting**: closing the same day twice keeps both
   closes, so a late payment is explained instead of hidden.
8. **Money reports are per bill and per period, and the CSV uses the same loader as the
   screen** — a downloaded file cannot disagree with the screen it came from.
9. **Historical prices are never rewritten**: the quote travels with the charge row, so an
   old bill can be reconstructed even after the service price changes.

## Services and staff (catalogue)

1. **Numbers are read the way people type them**: `١٥٠`, `150,50`, `1 200` and `45` are all
   valid. A blank price is refused rather than saved as zero.
2. **Every refusal names the field** — "the price must be a number", not "check the values".
3. **Only the owner or a manager changes the catalogue.** A staff account is told so; it is
   never silently redirected.
4. **Deleting a service or a staff member is a soft delete** (`is_active = false`) so old
   appointments and money keep pointing at a real row.
5. **A branch cannot be deleted when it is the last one.** A business always has somewhere
   to work.
6. The service's price and duration are snapshotted onto the appointment/ticket when it is
   created, so changing a price today never rewrites yesterday's revenue.
7. **The booking wizard books services, it does not create them.** When a business has no
   active service, the wizard says so and links the owner to the catalogue
   (`/dashboard/catalog?new=service`); the public booking page shows a customer-safe message
   instead. Next is unavailable until there is something to choose.
8. **Only active services are bookable.** A soft-deleted service disappears from the booking
   wizard and from the public page immediately, while its history stays readable.
