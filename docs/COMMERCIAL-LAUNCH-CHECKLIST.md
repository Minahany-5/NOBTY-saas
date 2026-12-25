# Commercial launch checklist

Nothing here is a claim of compliance. Items marked **[needs lawyer]** or
**[needs accountant]** must be reviewed by a professional in Egypt before the platform
takes money from businesses.

## A. Before the first paying business

### Product and operations
- [ ] Subscription enforcement switched on (`SUBSCRIPTION_ENFORCEMENT=on`) and the policy
      explained to the first customers
- [ ] Nightly subscription reconciliation running (`reconcileStatus` → `past_due`)
- [x] Dashboard revenue reads the ledger, not the row prices (P1-3, Priority 1)
- [x] Payment capture UI: full, partial, split, discount, surcharge, refund, void
- [x] End-of-day drawer screen per branch (with a difference and a note)
- [ ] Onboarding run-through by a non-technical person; time it (target < 15 min)
- [ ] Employee one-page training sheet printed for each branch (`OPERATIONS-GUIDE.md` §3)
- [ ] Paper fallback sheet printed in every branch for outages

### Reliability
- [ ] Backups scheduled and stored off-platform
- [ ] Restore drill executed and RTO/RPO written down (`BACKUP-AND-RECOVERY.md`)
- [ ] Rollback rehearsal: promote the previous deployment, confirm the site works
- [ ] Status page or health check monitored externally (`/api/health`)
- [ ] Error alerting: someone is told when `/api/health` is down or the error rate spikes

### Security
- [ ] Independent penetration test against the checklist in §D
- [ ] All findings of P0/P1 severity closed
- [ ] Secrets reviewed: no credential in git, no credential in logs
- [ ] Admin accounts limited to people who need them; 2FA on Vercel, Supabase, GitHub, email
- [ ] `CRON_SECRET` rotated from any value that has ever been pasted into a chat or ticket

### Email and messaging
- [ ] A domain owned and verified with a transactional provider (or a provider that allows a
      verified single sender), replacing Gmail SMTP
- [ ] SPF, DKIM and DMARC configured; delivery tested to Gmail, Outlook, Yahoo and a mobile
      number in Egypt
- [ ] Notification failure visible to the business ("3 reminders failed today")
- [ ] WhatsApp/SMS cost and consent decided (Meta template approval if used)

### Commercial
- [ ] Pricing page with monthly and annual prices, in EGP
- [ ] Refund policy written and shown before payment **[needs accountant]**
- [ ] Invoice template with the seller's tax details **[needs accountant]**
- [ ] VAT treatment decided (is the platform a service subject to VAT?) **[needs accountant]**
- [ ] Payment collection method decided (InstaPay today; gateway later)

### Legal and privacy
- [ ] Terms of service **[needs lawyer]**
- [ ] Privacy policy: what is stored, why, for how long, who can see it **[needs lawyer]**
- [ ] Data processing agreement template for businesses (they are the data controller for
      their customers; NOBTY is the processor) **[needs lawyer]**
- [ ] Consent captured for marketing messages, separate from service messages **[needs lawyer]**
- [ ] Data deletion request procedure (a business closes: what is deleted, when)
- [ ] Data export procedure (a business asks for its data) — finance ledger CSV exists; a full business export does not
- [ ] Retention periods defined (how long after closure is data kept)
- [ ] Egypt-specific obligations reviewed: personal data protection law, consumer protection,
      e-commerce record keeping, tax invoicing **[needs lawyer]**

### Documentation
- [ ] `PRODUCTION-READINESS.md`, `BUSINESS-RULES.md`, `OPERATIONS-GUIDE.md`,
      `BACKUP-AND-RECOVERY.md` read by whoever will run support
- [ ] Support mailbox and a phone number that is answered
- [ ] Escalation contacts written down (§6 of the operations guide)

## B. After launch — monitoring

| Cadence | Check |
|---|---|
| Every deploy | `/api/health` returns `ok`, `/b/<demo slug>` renders, one test booking |
| Daily | Error log review, notifications failed count, backup taken |
| Weekly | Database size vs plan, invocations vs quota, slowest endpoint |
| Monthly | Restore a backup into scratch, subscription reconciliation report, cost per business |
| Quarterly | Restore drill, dependency updates, security review of new routes |
| On incident | Timeline written down; if data was involved, whether a backup is needed |

Watch list: `/api/health` down, queue board not refreshing, notification failure rate,
database connections near 60, invocation usage above 70% of the quota (Hobby pauses the
deployment when a meter is exhausted — a business would stop working).

## C. Support procedures

| Request | Response |
|---|---|
| Payout/refund question | Ask for the payment reference, check `payments`, answer within 1 business day |
| "Delete my data" | Confirm identity, export first if requested, then delete per policy, record it |
| "Export my data" | Provide appointments, customers, payments as CSV (the export endpoint exists) |
| "The system did something strange" | Read `audit_logs` + `queue_events`: who, when, from/to status |
| Outage | Follow `OPERATIONS-GUIDE.md` §4; publish an update every 30 minutes |

## D. Independent security review — checklist to hand to the assessor

Give the assessor: the live URL, a disposable business account, the code, and this list.

**Authentication and session**
- [ ] Password policy, hashing parameters, reset token lifetime and single use
- [ ] Session fixation, cookie flags (`httpOnly`, `Secure`, `SameSite`), logout everywhere
- [ ] Sign-in lockout behaviour and its bypass via proxies (`X-Forwarded-For`)
- [ ] Protection of the super-admin area, privilege escalation between roles

**Tenant isolation**
- [ ] Every server action and route tested for cross-business access (IDOR)
- [ ] Branch-scoped staff cannot read or act outside their branch
- [ ] Exports and CSV endpoints scoped to the session's business

**Injection and output**
- [ ] SQL injection (parameterised queries only), including reporting/export queries
- [ ] XSS: reflected, stored, and the health page that builds HTML by hand
- [ ] CSV injection in exports (leading `=`, `+`, `-`, `@`)
- [ ] Server-side request forgery, open redirects, host header handling

**Business-logic abuse**
- [ ] Queue ticket spam, duplicate tickets, ticket guessing (`/track/<token>`)
- [ ] Rate limits under distributed requests; the per-instance limiter is a known weakness
- [ ] Payment proof upload: type, size, storage location, access control
- [ ] Public endpoints that write (`/api/qr` is restricted to same-site paths — re-verify)

**Infrastructure**
- [ ] Headers (CSP, framing, HSTS), TLS configuration, cookie scope
- [ ] Secret storage, environment separation between preview and production
- [ ] Logs: no personal data, no credentials, retention
- [ ] Dependency review (`npm audit`), supply chain of the build

**Data protection**
- [ ] What personal data is stored, where it lives, who can read it
- [ ] Backups encrypted, restores access-controlled
- [ ] Deletion and export actually remove/export everything they claim

**Out of scope for a code review, needs the platform owner**
- [ ] Vercel and Supabase account security (2FA, member list, API tokens)
- [ ] Email provider account security and sending reputation

## E. Go / no-go

Launch is **GO** when: every P0 in `PRODUCTION-READINESS.md` is closed, the restore drill has
been run, the legal documents exist, and an independent reviewer has signed off the security
checklist above.

Anything else is a partial launch — a pilot with one friendly business, clearly agreed in
writing, with the known gaps listed.
