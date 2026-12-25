-- Walk-in tickets carry their own price/duration snapshot.
--
-- Revenue used to come from completed appointments only, so customers served
-- through the QR queue never showed up in the numbers. The ticket now snapshots
-- the service price (and duration, used by the wait estimator) at join time.
--
-- ADD COLUMN IF NOT EXISTS keeps this safe to re-run.

ALTER TABLE "queue_entries" ADD COLUMN IF NOT EXISTS "price" numeric(10, 2);
--> statement-breakpoint
ALTER TABLE "queue_entries" ADD COLUMN IF NOT EXISTS "duration_minutes" integer;
