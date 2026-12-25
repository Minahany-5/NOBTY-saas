-- Priority 1 of the production-readiness mandate: the money interfaces.
--
-- Two additive changes, no data is dropped:
--   1. `surcharge` becomes a ledger kind. A discount (existing `adjustment`) lowers
--      what a customer owes; an additional charge must be able to raise it. Both are
--      separate rows, so the original quote stays visible.
--   2. `cash_reconciliations` records an end-of-day drawer count per branch. A drawer
--      is closed by writing a row, never by editing the ledger, so re-closing a day
--      after a late payment leaves both statements behind.

ALTER TABLE "service_payments" DROP CONSTRAINT IF EXISTS "service_payments_kind_check";
--> statement-breakpoint
ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_kind_check"
  CHECK ("kind" IN ('charge', 'refund', 'adjustment', 'surcharge'));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_reconciliations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "branch_id" uuid,
  "day" text NOT NULL,
  "currency" text DEFAULT 'EGP' NOT NULL,
  "expected_cash" numeric(10, 2) NOT NULL,
  "counted_cash" numeric(10, 2) NOT NULL,
  "difference" numeric(10, 2) NOT NULL,
  "by_method" jsonb,
  "note" text,
  "closed_by" uuid,
  "closed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "cash_reconciliations" ADD CONSTRAINT "cash_reconciliations_business_id_businesses_id_fk"
    FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "cash_reconciliations" ADD CONSTRAINT "cash_reconciliations_branch_id_branches_id_fk"
    FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "cash_reconciliations" ADD CONSTRAINT "cash_reconciliations_closed_by_users_id_fk"
    FOREIGN KEY ("closed_by") REFERENCES "users"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_reconciliations_business_day_idx"
  ON "cash_reconciliations" ("business_id", "day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_reconciliations_branch_day_idx"
  ON "cash_reconciliations" ("branch_id", "day");
