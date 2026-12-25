# Scaling and operating costs

Three kinds of numbers appear here and they are labelled everywhere:

- **Measured** — taken from the real deployment or from a real query in this session.
- **Assumption** — a stated guess used for arithmetic.
- **Estimate** — the arithmetic result. Not a benchmark, not a vendor promise.

## 1. Measured facts (24 December 2026)

| Fact | Value | Source |
|---|---|---|
| Database size, whole project | **13 MB** (1 business, 3 appointments, 4 tickets) | `pg_database_size` |
| Row cost incl. indexes: appointment | **418 B** | measured delta over 3,000 rows |
| Row cost: queue ticket | **300 B** | same |
| Row cost: customer | **259 B** | same |
| Row cost: notification | **319 B** | same |
| Row cost: audit row | **210 B** | same |
| One customer visit (visit + ticket + customer amortised + reminder + audit) | **≈ 1.2 kB** | derived |
| `max_connections` on the project | **60** | `current_setting` |
| `/api/health` latency, functions in `fra1` | **80 ms** cold, **3 ms** warm | live probe |
| Same endpoint before the region fix (functions in `iad1`) | **679–691 ms** | live probe |
| `/api/queue/<token>` throughput, one process, 20 clients | **182 req/s**, p50 93 ms, p95 158 ms | local load probe |
| `/b/<slug>` public page | **90 req/s**, p50 215 ms | same |
| `/display/<slug>` TV page | **103 req/s**, p50 81 ms | same |
| Vercel plan | Hobby: 1M invocations, 4 CPU-h, 360 GB-h, 100 GB transfer / month | vendor docs, Dec 2026 |
| Supabase plan | Free: 500 MB database, 60 direct connections, no PITR | project settings |

## 2. Load model per business (assumption)

A business with **60 visits/day**, 10 opening hours, average wait 15 minutes:

| Traffic | Count per day | Basis |
|---|---|---|
| Booking/track page views | ~240 | 4 pages per customer (assumption) |
| Queue polls (10 s interval, 15 min wait) | 2,700 | 30 walk-ins × 90 polls (measured interval) |
| Of those, edge-cached (5 s `s-maxage`) | ~50% → 1,350 reach a function | assumption |
| TV display refresh (8 s board, display page interval) | ~1,800 | 10 h × 3/min (measured interval) |
| **Total invocations/day** | **≈ 3,400** | estimate |
| **Total invocations/month** | **≈ 102,000** | estimate |
| Database growth | **2.2 MB/month**, 26 MB/year | measured rows × 60 visits |
| Emails | 120/day, 3,600/month | 2 per visit (assumption) |

## 3. Monthly cost by size (estimate)

Unit prices used: Vercel Functions **$0.60 / 1M invocations**, **$0.128 / CPU-hour**,
**$0.0106 / GB-hour**; Vercel Pro **$20/seat**; Supabase Pro **$25** (8 GB, PITR); email
provider **$20 / 50,000 messages** (vendor list prices, verify before budgeting).
CPU assumption: **30 ms average** per invocation (the measured p50 is 93 ms wall, most of
which is I/O wait, which is not billed as CPU).

| Businesses | Visits/day each | Invocations/month | CPU-h/month | DB growth/month | Fixed | Variable | **Total/month** | Per business |
|---|---|---|---|---|---|---|---|---|
| 10 | 60 | 1.0 M | 8.5 | 22 MB | $45 | ~$20 (email) | **~$65** | ~$6.5 |
| 50 | 60 | 5.1 M | 42 | 110 MB | $45 | ~$95 | **~$140** | ~$2.8 |
| 100 | 60 | 10.2 M | 85 | 220 MB | $45 | ~$185 | **~$230** | ~$2.3 |
| 100 | 200 | 30 M | 250 | 730 MB | $45 | ~$545 | **~$590** | ~$5.9 |
| 500 | 60 | 51 M | 425 | 1.1 GB | $45 | ~$930 | **~$975** | ~$2.0 |
| 1,000 | 60 | 102 M | 850 | 2.2 GB | $45–70 | ~$1,860 | **~$1.9k** | ~$1.9 |
| 1,000 | 200 | 300 M | 2,500 | 7.2 GB | $70–120 | ~$5,500 | **~$5.6k** | ~$5.6 |

Reading the table: cost is dominated by **requests**, not by data. At EGP 300–500 per month
per business the margin stays comfortable until roughly 500 businesses, after which the
polling pattern (not the business logic) is what costs money.

## 4. Database at scale

| Businesses × visits | Rows/month (visits) | Growth/year | Fits |
|---|---|---|---|
| 10 × 60 | 18,000 | 264 MB | Supabase Free (500 MB) for ~2 years |
| 100 × 60 | 180,000 | 2.6 GB | Pro (8 GB) comfortably |
| 500 × 60 | 900,000 | 13 GB | Pro + storage add-on, or archive |
| 1,000 × 200 | 6,000,000 | 86 GB | needs partitioning/archival |

Connections are the first hard wall: **60 direct connections** with `DATABASE_POOL_MAX=1`
allows 60 concurrent function instances. Use the pooler (port 6543) before traffic makes
that matter; it is a URL change, not a code change.

## 5. Cheap improvements before expensive infrastructure

Ordered by saving per unit of effort — the first four need no new services:

1. **Edge-cache the queue API** (done: `s-maxage=5`): halved poll invocations.
2. **Poll interval 10 s** (done) instead of 5 s: halved again.
3. **TV display refresh**: 8 s → 20 s while nobody is being served, back to 8 s when the
   "now serving" number changes. Saves ~60% of display invocations without anyone missing a
   turn. *Not implemented.*
4. **Combine board reads**: one `/api/board/[slug]` call per refresh instead of a full page
   render. *Not implemented.*
5. **Archive closed tickets** older than 90 days into a summary table. The queue never reads
   them; reports use the summary. Keeps the hot tables small.
6. **Batch notifications** through a queue instead of inline sends.
7. Only after the above: a paid email provider, Supabase Pro + PITR, higher Vercel tier.

## 6. Costs that are not usage-based but are still real

| Item | Monthly | Note |
|---|---|---|
| Domain | ~$1 | the owner has none yet; SMTP deliverability needs one |
| Transactional email | $0–20 | Gmail SMTP is free but caps at ~500/day platform-wide |
| Backups storage | ~$1 | off-platform dumps |
| SMS/WhatsApp (if enabled) | unknown | not priced yet, per-message cost in Egypt |
| Support time | the real cost | one person per 50–100 businesses at this feature level |

## 7. What would change the numbers most

1. **Email provider quota** — Gmail's ~500/day is the binding limit today, not compute.
2. **Polling** — every second shaved off every customer's poll is the cheapest saving.
3. **DB connection cap** — the pooler, before a big customer signs.
