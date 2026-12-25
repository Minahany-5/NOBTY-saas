# Subscription lifecycle

## States

```
signup ──▶ trialing ──(period ends)──▶ active ──(period ends)──▶ past_due ──(grace ends)──▶ expired
                └──────────────────────(payment approved)──────────────────────────────┘
cancelled: paid until current_period_end, then expired
```

`past_due` is not a punishment, it is the grace window. `expired` is a restriction, not a
deletion.

| Phase | New bookings | New walk-in tickets | Read existing data | Queue board | Notifications |
|---|---|---|---|---|---|
| trial | yes | yes | yes | yes | yes |
| paid | yes | yes | yes | yes | yes |
| grace (7 days) | yes | yes | yes | yes | yes |
| expired | **no** | **no** | yes | yes | yes (existing appointments still remind) |
| cancelled, period running | yes | yes | yes | yes | yes |
| cancelled, period over | no | no | yes | yes | yes for already booked visits |

**Existing appointments are never cancelled by expiry.** A customer who booked before the
period ended is still expected; the business can still serve and record them.

## What is implemented

- `src/lib/subscription-core.ts` — `subscriptionState()`, `reconcileStatus()`,
  `checkLimit()`, `periodAmount()`, `nextPeriodEnd()`; 13 unit checks
  (`npm run test:subscription`).
- The state machine is applied to **new** business in `joinQueueAction` when
  `SUBSCRIPTION_ENFORCEMENT=on`. It is **off by default**: the live deployment keeps
  accepting bookings until the owner decides.
- Plan limits are enforced when adding staff and branches (`checkLimit`, used by
  `src/actions/catalog.ts`); a downgrade keeps what exists and refuses additions.

## What is not implemented

| Gap | Next step |
|---|---|
| No scheduled job marks `past_due` | `GET /api/cron/subscriptions` calling `reconcileStatus` (a status write, never a delete) |
| Booking (appointments) is not gated, only queue joins | The same `allowsNewBusiness` check in `createPublicBookingAction` |
| No banner for the owner at `trial_ending` / `grace` / `expired` | Render `subscriptionState().notice` in the dashboard layout |
| No invoice document | Generate from `payments` (approved) with `periodAmount()` |
| No proration on upgrade/downgrade | Decide the policy first: next period or immediate with credit |
| Failed-payment retry flow | Out of scope until a payment gateway exists; today payments are manual with proof |

## Payment flow today (manual)

1. Owner submits a payment (InstaPay / wallet / bank) with a reference → `payments.status = pending`.
2. A super admin reviews it in `/admin` and approves.
3. Approval extends `current_period_end` by one month or one year (`nextPeriodEnd`).

## What happens on cancellation

- `subscriptions.status = 'cancelled'`, the paid period is honoured to its end.
- At the end: new bookings refused, everything else readable, nothing deleted.
- Reactivation: a new approved payment sets `active` and a new period; the business finds
  all their data exactly where they left it.

## Refund policy (needs a business decision)

The code records refunds (`payments.status = 'rejected'` covers a rejected submission).
A *refund of a paid subscription* has no flow yet: it is a manual decision, and the policy
belongs in the terms document — see `COMMERCIAL-LAUNCH-CHECKLIST.md`.
