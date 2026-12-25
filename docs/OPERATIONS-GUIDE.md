# Operations guide

Roles: **business owner** (billing, branches, staff), **manager** (branch operations),
**staff** (queue and appointments), **platform admin** (super admin, plans, payments).

## 1. Onboarding a business (about 10 minutes)

1. The owner registers at `/register` → the business, its first branch and a 30-day trial
   are created automatically.
2. **Settings**: name, slug, phone, address, time zone, currency, brand colour. The slug is
   the public address (`/b/<slug>`, `/q/<slug>`) — change it before printing a QR code.
3. **Branches**: opening time, closing time, working days. Overnight branches (e.g.
   18:00–02:00) must set the closing time earlier than the opening time.
4. **Services**: name (Arabic and English), duration, buffer, price, and which staff
   perform it. Only active services appear on the public form.
5. **Staff**: name, branch, and the services they can perform.
6. **Queue**: print the QR from *Queue → QR*, one per branch; the customer scans and takes a
   ticket. The TV view is `/display/<slug>`.
7. **Billing**: choose a plan, submit the payment reference. The business stays on trial
   until an admin approves it.

## 2. Daily routine — manager

| When | What |
|---|---|
| Opening | Open *Queue*, check the branch is the right one, confirm staff are active |
| During the day | "Call next" per counter; "Recall" if the customer did not hear; "Requeue" a late customer |
| Trouble | Transfer a ticket to another employee; change a ticket's service; correct an amount before closing |
| Closing | "Clear the waiting list" only after every customer has been served or marked |
| End of day | **Money → Today**, count the drawer, enter the counted cash, note any difference |

## 3. Daily routine — staff (training summary)

1. A walk-in scans the QR and gets a number; you see them under **Waiting** with the wait
   estimate.
2. **Call** the next customer — the number appears on the TV and the customer's phone page.
3. **Start** when they sit; **Complete** when they are done. Completing closes the money for
   that visit.
4. Pressed Complete by mistake? **Undo** on the same screen within 20 minutes. Afterwards the
   correction has to be a refund or a discount on **Money** — ask the manager.
5. Money: open **Money**, find the customer's bill, enter what they paid (cash, card,
   InstaPay, wallet or split across two). The rest stays owed on the bill. Discounts,
   charges, refunds and voids are manager-only.
5. Do not use two devices to complete the same ticket: the second one is refused on purpose.

## 4. Manual branch operation during an outage

NOBTY does **not** support offline operation. If the branch loses internet:

1. Take names on paper in arrival order and hand out sequential numbers from the paper list.
2. Serve customers in that order; do not rely on the screen.
3. When the connection returns, reconcile the paper list on the board: create the missing
   tickets (or complete the ones already served) so the day's reports are complete.
4. Record the outage in the daily note (`audit_logs` is not a note pad; use the business
   notebook) so a later mismatch is explainable.

Screen-only outages (TV/board) are not business outages: keep serving and refresh when the
screen returns.

## 5. Support procedures

| Symptom | First check | Escalate when |
|---|---|---|
| "The QR does not work" | Is the business active, queue enabled, and the branch open? | The page returns 404 for an existing business |
| "The wait time is wrong" | Is there a booking due soon? Is the staff list correct? | Estimates are wrong for an empty queue with no bookings |
| "I cannot log in" | Lockout after 10 failed attempts lasts 15 minutes | The account is locked out repeatedly |
| "The money is wrong" | Compare the ledger rows for that visit | Ledger and report disagree after P1-3 is done |
| "Emails are not arriving" | Check the notification row status and `last_error` | Provider quota or credentials |

## 6. Incident escalation

| Severity | Example | Who | Target |
|---|---|---|---|
| S1 | Site down, database unreachable, data loss | Platform admin immediately | Acknowledge in 15 min, workaround in 1 h |
| S2 | One business blocked from booking/queue | Platform admin same day | 4 working hours |
| S3 | A wrong report, a UI glitch | Admin / engineer, next working day | 3 working days |
| S4 | Cosmetic | Backlog | Next release |

During an S1, the platform owner is the single point of communication; businesses are told
what is known, what is not, and the next update time. No estimates are published before a
rollback or restore has been attempted.

## 7. Service availability targets (proposed, not yet measured)

| Target | Value | Basis |
|---|---|---|
| Availability | 99.5% monthly (~3.6 h) | Vercel + Supabase free tiers have no SLA |
| RPO | 24 h (manual dump) / ≤5 min with Supabase Pro PITR | see `BACKUP-AND-RECOVERY.md` |
| RTO | 1 h (restore from dump), 2 h (rollback a bad deployment) | to be proven by a drill |

These are **proposals**. Nothing has been measured yet; a restore drill is required before
the numbers can be quoted to a customer.

## 8. Responsibilities

| Area | Owner |
|---|---|
| Deployments and rollbacks | Platform admin |
| Database backups and restore drills | Platform admin |
| Business data accuracy (services, prices, staff) | Business owner |
| Queue discipline during the day | Branch manager |
| Customer complaints about waiting | Branch manager |
| Legal documents, refunds, VAT | Business owner (and a lawyer) |
