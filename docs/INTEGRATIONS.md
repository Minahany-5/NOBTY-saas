# Integrations

Everything in this file is optional. With no keys the app still runs: email and WhatsApp
messages are queued and shown in-app instead of delivered, and the AI assistant returns its
rule-based answer.

`/admin/settings` shows the live state of each integration (`integrationStatus()` in
`src/lib/env.ts`) so you can confirm a key was picked up without reading logs.

---

## Email — Resend (domain) or SMTP (no domain)

Two interchangeable transports. `EMAIL_TRANSPORT=resend|smtp` forces one; otherwise
`RESEND_API_KEY` wins when both are set and the SMTP relay is used when only that is configured. `integrationStatus().email.transport` reports which one is live.

| SMTP variable | Purpose |
| --- | --- |
| `SMTP_HOST` | Relay host, e.g. `smtp.gmail.com`, `smtp-relay.brevo.com`, `smtp.sendgrid.net`. |
| `SMTP_PORT` | `587` (STARTTLS) or `465` (implicit TLS). |
| `SMTP_SECURE` | `true` forces implicit TLS; default follows the port. |
| `SMTP_USER` / `SMTP_PASS` | Relay credentials — for Gmail use the mailbox and a 16-character app password. |

`EMAIL_FROM` defaults to `NOBTY <SMTP_USER>` when only SMTP is configured. Sending through a
mailbox (Gmail, Brevo single-sender, SendGrid single-sender) needs no domain and works for real
customers, with the caveats of a free mailbox: Gmail caps at ~500 recipients/day, there is no
branded `no-reply@yourdomain` sender, and a burst of complaints can get the mailbox rate-limited.
Move to Resend + a verified domain before scaling. The Resend webhook (bounce/complaint feedback)
does not apply to SMTP delivery.

## Email — Resend

| Variable | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Send API key (`re_…`). |
| `EMAIL_FROM` | Verified sender, e.g. `NOBTY <bookings@yourdomain.com>`. |
| `RESEND_WEBHOOK_SECRET` | Svix signing secret (`whsec_…`) for delivery events. |

1. Verify the sending domain in Resend (DNS records), otherwise delivery is refused.
2. Create an API key with *Sending* permission and set `RESEND_API_KEY` + `EMAIL_FROM`.
3. Add a webhook pointing at `https://<your-domain>/api/webhooks/resend` with events
   `email.bounced`, `email.complained`, `email.delivery_delayed`. Resend signs with Svix:
   the handler verifies `svix-id.svix-timestamp.body` with HMAC-SHA256 over the base64-decoded
   secret and returns 401 on mismatch. Bounces mark the matching outbox row `failed`.

Without `RESEND_WEBHOOK_SECRET` the endpoint still accepts payloads — do not run that way in
production.

**Current production state (2026-12-24).** `RESEND_API_KEY` is set for production/preview/development,
`EMAIL_FROM` is unset so mail goes out as `NOBTY <onboarding@resend.dev>`. Resend only lets that
testing sender deliver to the mailbox that owns the Resend account; every other recipient is refused
with a 403 and the outbox row records it in `last_error`. Verify a domain and set `EMAIL_FROM`
before sending to real customers.

Auth mail (verification, password reset) is drained inline by `sendAuthEmail` right after it is
queued — `deliverPending(5, { channel: "email" })` — so it does not wait for the daily cron at
06:00 UTC. Booking reminders still ride the outbox and the cron.

---

## WhatsApp — Meta Cloud API

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_TOKEN` | Permanent access token. |
| `WHATSAPP_PHONE_NUMBER_ID` | Sender phone number id. |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | WABA id (informational). |
| `WHATSAPP_APP_SECRET` | App secret; verifies `x-hub-signature-256`. |
| `WHATSAPP_VERIFY_TOKEN` | Random string you also paste into Meta's webhook form. |
| `WHATSAPP_DISPLAY_NUMBER` | Number shown in the UI. |
| `WHATSAPP_API_VERSION` | Defaults to `v26.0`. |
| `WHATSAPP_DEFAULT_COUNTRY_CODE` | Defaults to `20` (Egypt) for local numbers. |
| `WHATSAPP_TEMPLATE_BOOKING` / `_REMINDER` / `_QUEUE` | Approved template names. |

Setup:

1. In Meta → WhatsApp → API setup, copy the phone number id and generate a permanent token
   (System User token, `whatsapp_business_messaging` scope).
2. Register the webhook URL `https://<your-domain>/api/webhooks/whatsapp` with your verify
   token. The GET handler answers `hub.challenge` only when `hub.verify_token` matches.
3. Subscribe to the `messages` field. POSTs are verified against `WHATSAPP_APP_SECRET`; the
   handler always answers 200 once the payload is authentic because Meta retries hard.
4. Create and get approval for the three message templates. Business-initiated messages
   outside a 24-hour window must use an approved template or Meta rejects them.

Phone numbers are normalised to E.164 using `WHATSAPP_DEFAULT_COUNTRY_CODE` before sending.

---

## AI assistant

| Variable | Purpose |
| --- | --- |
| `AI_PROVIDER` | `openai`, `anthropic`, `google`, `groq`, `openrouter`, `deepseek` or `custom`. |
| `AI_API_KEY` | Provider key. |
| `AI_MODEL` | Model id, e.g. `gpt-4o-mini`. |
| `AI_BASE_URL` | Only for OpenAI-compatible gateways. |
| `AI_DAILY_LIMIT` | Per-business request budget (default 50). |
| `AI_MAX_TOKENS` | Response cap (default 2000). |
| `AI_FALLBACK_*` | Same four fields for a second provider. |

`src/lib/ai.ts` builds a business-scoped snapshot (today's appointments, revenue, top
services, staff load) and sends it with the operator's question. Providers are attempted in
order; if all fail, the assistant falls back to a deterministic answer computed from the same
snapshot, so the page never errors. Usage is counted in `analytics_events` per business per
day and enforced before the call.

Nothing in the prompt leaves the tenant: the snapshot is filtered by `business_id` first.

---

## Scheduler (cron)

`GET|POST /api/cron/notifications` with `Authorization: Bearer $CRON_SECRET`:

- drains up to 50 queued notifications (`deliverPending`),
- queues 24-hour reminders for confirmed appointments that do not have one yet,
- deletes expired sessions.

`vercel.json` schedules it daily at 06:00 UTC. That is the maximum frequency on Vercel Hobby.
For reminders that actually land an hour before the appointment, point an external scheduler
(cron-job.org, GitHub Actions, EasyCron, a VPS crontab) at the same URL every 5–10 minutes and
keep the header. Both can run at once: every query is idempotent, and reminders are deduped by
`notifications.dedupe_key`.

`NOTIFICATION_SCHEDULER=1` (or any non-empty value other than `0`/`false`) tells the UI that a
scheduler is running, so the settings page stops warning about it.

---

## QR codes

`/api/qr?data=<url>` renders a PNG with the `qrcode` package, cached for a day. The dashboard
surfaces a QR for the public booking page (`/b/<slug>`) and one for the live queue
(`/q/<slug>`); both encode `link(...)`, which uses `APP_URL` so printed codes keep working.

---

## Payments

Manual only. A business submits an InstaPay/wallet/bank reference plus a proof URL; a
super-admin approves or rejects it in `/admin/payments`, which flips the subscription to
`active`/`past_due`. There is no PSP integration to configure — and deliberately no card data
in the system.

## Analytics

First-party. `analytics_events` stores `name`, `path` and a small JSON payload per business;
`src/lib/metrics.ts` aggregates them alongside appointments. No cookies, no third-party
script, nothing to configure.

---

## Verifying a deployment

```bash
curl -s https://<your-domain>/api/health          # {"ok":true,"db":true,...}
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $CRON_SECRET" \
  https://<your-domain>/api/cron/notifications    # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<your-domain>/api/cron/notifications  # 401
```

Meta webhook verification (replace the token with `WHATSAPP_VERIFY_TOKEN`):

```bash
curl -s "https://<your-domain>/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=$WHATSAPP_VERIFY_TOKEN&hub.challenge=ping"
```
