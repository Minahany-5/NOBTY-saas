-- Phase 3: a money ledger for customer payments.
--
-- Revenue used to be "the price on the appointment / ticket", which cannot express
-- a partial payment, a discount, a refund or a correction: those all rewrote the
-- single number. A ledger appends rows instead, so history is never overwritten and
-- expected (quoted) and collected (received) are separate facts.

CREATE TABLE IF NOT EXISTS "service_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "branch_id" uuid,
  "appointment_id" uuid,
  "queue_entry_id" uuid,
  "customer_id" uuid,
  "kind" text NOT NULL,
  "method" text NOT NULL,
  "amount" numeric(10, 2) NOT NULL,
  "expected_amount" numeric(10, 2),
  "currency" text DEFAULT 'EGP' NOT NULL,
  "status" text DEFAULT 'recorded' NOT NULL,
  "note" text,
  "recorded_by" uuid,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "voided_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_business_id_businesses_id_fk"
    FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_branch_id_branches_id_fk"
    FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_appointment_id_appointments_id_fk"
    FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_queue_entry_id_queue_entries_id_fk"
    FOREIGN KEY ("queue_entry_id") REFERENCES "queue_entries"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_customer_id_customers_id_fk"
    FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_recorded_by_users_id_fk"
    FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_payments_business_time_idx" ON "service_payments" ("business_id", "recorded_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_payments_branch_time_idx" ON "service_payments" ("branch_id", "recorded_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_payments_appointment_idx" ON "service_payments" ("appointment_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_payments_queue_idx" ON "service_payments" ("queue_entry_id");
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_kind_check"
    CHECK ("kind" in ('charge','refund','adjustment'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_method_check"
    CHECK ("method" in ('cash','card','instapay','wallet','other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_status_check"
    CHECK ("status" in ('recorded','voided'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_amount_check"
    CHECK ("amount" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
