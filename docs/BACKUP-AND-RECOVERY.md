# Backup and disaster recovery

**Status: not implemented. This document is the procedure to follow, not a description of
something that already runs.** No backup job exists in the repository, and the database is
on a plan without point-in-time recovery. Both are launch blockers (P0-6).

## What exists today

| Fact | Value |
|---|---|
| Database | PostgreSQL 17.12, Supabase project in `eu-central-1`, database size 13 MB (24 Dec 2026) |
| Automated backups | **none on the current plan** (no PITR) |
| Backups in the repository | none, and none should ever be committed |
| Application rollback | Vercel keeps previous deployments; `vercel` can promote a previous one |
| Data model safety | new migrations are additive; destructive SQL is not used |

## Objectives

| Objective | Target | How it is met |
|---|---|---|
| RPO (max data loss) | 24 h today, ≤5 min after Supabase Pro | nightly `pg_dump` now; PITR when the plan changes |
| RTO (time to restore) | 1 h for a dump restore, 2 h for a bad deployment | drill required to prove it |
| Retention | 7 daily, 4 weekly, 3 monthly | external storage, encrypted |

## Backup procedure (manual, until scheduled)

```bash
# never write the dump inside the repository
pg_dump "$DATABASE_URL" --no-owner --no-privileges --format=custom \
  --file "$HOME/backups/nobty-$(date -u +%Y%m%dT%H%M).dump"
```

1. Store off-platform (Supabase storage bucket, S3, or an encrypted drive), never in git.
2. Verify the file: `pg_restore --list <file> | head`.
3. Record the timestamp and size in the ops log.
4. Take one immediately before any migration, without exception.

A nightly job (`/api/cron/backup`) is the natural home for this once a storage target
exists; it is deliberately not implemented yet because there is nowhere safe to put it.

## Restore procedure

```bash
# 1. restore into a scratch database first, never straight into production
createdb nobty_restore
pg_restore --no-owner --no-privileges --dbname nobty_restore <file>

# 2. sanity checks
psql nobty_restore -c "select count(*) from businesses;"
psql nobty_restore -c "select count(*) from appointments;"
psql nobty_restore -c "select sum(amount) from service_payments where kind = 'charge';"

# 3. point the application at it (VERCEL env DATABASE_URL) or copy specific tables back
```

For a partial loss (one business deleted by mistake), restoring into a scratch database and
copying the affected rows back is safer than replacing the whole database.

## Restore drill — required before launch

Nobody should promise a 1-hour RTO without having done this once. The drill:

1. Take a dump of production.
2. Restore into a fresh database, start the application against it locally.
3. Log in, open the queue, complete a ticket, check the report.
4. Record the wall-clock time and the result in this document.

**Result: not run yet.** This is an honest gap, not a completed item.

## Rollback plan (application)

1. A bad deployment is rolled back by promoting the previous Vercel deployment — no code
   change, seconds to switch (`dpl_APxqnqbrMK5VxozSSoQdQE3DUYFK` is the current production
   deployment; `dpl_5LZzAMiKhsxUS9xRFfKZ92sK4xPC` is the previous one).
2. A bad migration is **not** rolled back with `drop`: new tables and columns are additive,
   so the old code keeps working against the new schema. If a migration must be undone, it
   is done as a forward-fix migration.
3. A bad data change is corrected with a recorded correction (a new ledger row, a reopened
   ticket), not by editing history.

## What is irreplaceable

| Data | If lost |
|---|---|
| Appointments for the next days | Customers arrive to nothing — the most damaging loss |
| `service_payments` | Money history; cannot be reconstructed from anything else |
| `customers` (phone, spend) | Loyalty and contact history |
| `audit_logs`, `queue_events` | Operational explanations (who did what) |
| Plans, businesses, staff, services | Recreated by hand, slowly |

Priority for any restore: appointments → payments → customers → everything else.

## Responsibilities

| Task | Owner | Frequency |
|---|---|---|
| Dump and store | Platform admin | Daily (manual until scheduled) |
| Restore drill | Platform admin | Before launch, then quarterly |
| Migration pre-check | Engineer | Before every migration |
| Incident comms | Platform admin | Every S1 |
