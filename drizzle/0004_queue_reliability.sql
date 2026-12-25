-- Phase 2: queue reliability.
--
-- * queue_events records every transition, so an accidental action can be traced
--   and explained later, and so "who called this ticket first" is answerable.
-- * called_count / last_called_at let the desk see how many times a customer was
--   called before a no-show decision.
-- * requeued_from_id links a replacement ticket to the one it replaced, so a late
--   customer keeps their history instead of looking like a brand new walk-in.
--
-- Everything is additive: no column is dropped, no row is rewritten.

CREATE TABLE IF NOT EXISTS "queue_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "queue_entry_id" uuid,
  "action" text NOT NULL,
  "from_status" text,
  "to_status" text,
  "reason" text,
  "actor_user_id" uuid,
  "meta" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "queue_events" ADD CONSTRAINT "queue_events_business_id_businesses_id_fk"
    FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "queue_events" ADD CONSTRAINT "queue_events_queue_entry_id_queue_entries_id_fk"
    FOREIGN KEY ("queue_entry_id") REFERENCES "queue_entries"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "queue_events" ADD CONSTRAINT "queue_events_actor_user_id_users_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "queue_events_business_idx" ON "queue_events" ("business_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "queue_events_entry_idx" ON "queue_events" ("queue_entry_id", "created_at");
--> statement-breakpoint
ALTER TABLE "queue_entries" ADD COLUMN IF NOT EXISTS "called_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "queue_entries" ADD COLUMN IF NOT EXISTS "last_called_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "queue_entries" ADD COLUMN IF NOT EXISTS "requeued_from_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_requeued_from_id_queue_entries_id_fk"
    FOREIGN KEY ("requeued_from_id") REFERENCES "queue_entries"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- One open ticket per customer per business: the database refuses the second one
-- even if two requests race past the application check.
CREATE UNIQUE INDEX IF NOT EXISTS "queue_entries_open_per_customer_idx"
  ON "queue_entries" ("business_id", "customer_id")
  WHERE "status" in ('waiting', 'called', 'serving');
