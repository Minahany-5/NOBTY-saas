# Queue lifecycle

The queue is the part of NOBTY that customers physically stand in, so its rules are
written once, in `src/lib/queue-lifecycle-core.ts`, and applied atomically in
`src/actions/queue.ts`. The rules are pure functions, so they are unit tested
(`npm run test:lifecycle`, 22 checks) and reused by the board, the API and the tests.

## States

| State | Meaning | Occupies the line | Counts as revenue |
|---|---|---|---|
| `waiting` | Has a ticket, not called yet | yes | on completion |
| `called` | Their number was announced, not started | yes | on completion |
| `serving` | In the chair | yes | on completion |
| `done` | Served and money recorded | no | yes |
| `no_show` | Called, did not come | no | no |
| `cancelled` | Removed (customer left, end of day) | no | no |

Closed states are final except through the correction window (§ Corrections).

## Allowed transitions

| Action | From | To | Notes |
|---|---|---|---|
| Call next | `waiting` | `called` | Atomic claim, `SKIP LOCKED`: two employees get two different customers |
| Recall | `called`, `serving` | unchanged | Repeats the announcement; `called_count` increments |
| Start | `called`, `waiting` | `serving` | `waiting` allowed when the desk skipped the call |
| Complete | `serving`, `called` | `done` | Writes the visit, the money and a ledger charge, once |
| No-show | `waiting`, `called`, `serving` | `no_show` | Reversible, and the customer can be requeued |
| Cancel | `waiting`, `called`, `serving` | `cancelled` | Used by "remove" and by end-of-day |
| Reopen | `done`, `no_show`, `cancelled` | `serving` / `waiting` / `waiting` | Inside the correction window only |
| Transfer | open | unchanged | Another employee and/or branch; branch-scoped staff cannot cross branches |
| Change service | `waiting`, `called` | unchanged | Re-prices from the service, keeps the audit trail |
| Assign staff | open | unchanged | Same-branch rule as transfer |

Anything else is refused with a code the UI can show: `invalid_action`,
`closed_ticket`, `stale`, `correction_window`, `unknown_status`.

## Concurrency — the two cases that used to break

1. **Two employees call at the same moment.** `callNextAction` selects the oldest
   waiting ticket `FOR UPDATE SKIP LOCKED` inside a transaction, then updates it with
   `where status = 'waiting'`. Two calls take two tickets. The integration test proves
   the SQL shape; it is skipped on the single-connection test server and must be run
   against a real PostgreSQL in CI.
2. **Two screens complete the same ticket.** Every transition form carries the status
   the screen rendered (`expected`). The update is conditional on the stored status, so
   the second screen changes nothing and is told `stale` instead of closing a second
   time. Money is credited once, guarded by the previous status.

## Duplicate tickets

A customer who taps twice, reloads, or reopens the tab keeps the ticket they already
have: `joinQueueAction` returns the existing open ticket. The database enforces the
same rule with a partial unique index on `(business_id, customer_id)` where the status
is open, so a racing pair of requests cannot create two tickets either.

## Late arrivals, missed turns, customers who leave

- **Late for an appointment**: the appointment stays; staff complete it when served or
  mark it `no_show` (P1-5: no automatic no-show window yet).
- **Missed their turn**: staff press "No-show" (or call again up to
  `MAX_CALLS_BEFORE_MISSED = 3`, which the board shows as a warning).
- **Came back**: "Requeue" creates a **new** ticket linked by `requeued_from_id`. The
  line order reflects the real arrival time and the history shows the earlier visit.
- **Left the branch**: "Remove" cancels; revenue is not affected.

## Employees

- **Unavailable mid-shift**: transfer their open tickets to another employee; the ticket
  keeps its position, only the owner changes.
- **Switches branch**: a branch-scoped member cannot move a ticket out of their branch;
  the owner can move it anywhere in the business. Walk-in tickets are routed to a branch
  at creation (chosen branch → staff's branch → the only branch), and the join form
  requires a branch when the business has more than one.
- **Closes the branch with people waiting**: `decideBranchClose()` refuses without an
  explicit confirmation and reports how many are waiting; the confirmed path requeues
  or cancels them with a reason on each event.
- **Temporarily stops a service**: deactivating a service removes it from the join form;
  existing tickets keep their snapshot price and duration.

## Customer-facing status

`/track/[token]` and `/api/queue/[token]` show: ticket number, position, current number
being served, how many are waiting, and a wait figure. The figure is a **range** whenever
the estimate is uncertain (a booking is due, or four or more people are waiting), because
a single number is a promise the queue cannot keep. `presentWait()` decides this, and the
`bookedAhead` flag tells the customer why they are waiting longer.

## Operational history

Every transition appends a row to `queue_events`: business, ticket, action, from/to
status, reason, actor, timestamp and free-form metadata. Nothing is updated or deleted,
so "who completed ticket 12 and when" is answerable months later. `audit_logs` keeps the
business-level actions (price edits, reopen with reason) alongside it.

## Correction window

`CORRECTION_WINDOW_MINUTES = 20` after a ticket closes, "Undo" is offered on the board:

- `done` → back to `serving`, and the visit/money it credited are reversed: one refund
  row in the ledger, customer visits/spend/points decremented (never below zero).
- `no_show` / `cancelled` → back to `waiting`.

After the window the correction has to be an explicit adjustment, so the day's numbers
do not move silently at midnight.

## Not implemented

- Automatic no-show after N minutes of being called (the data is there: `last_called_at`).
- Queue transfer between *businesses* (correctly refused; out of scope).
- Announcement audio/voice on the TV display.
