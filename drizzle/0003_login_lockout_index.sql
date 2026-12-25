-- Failed sign-ins are counted per address to lock out password guessing across
-- serverless instances (the in-memory limiter cannot see other instances).
-- Partial index so the lookup stays cheap on a large audit table.

CREATE INDEX IF NOT EXISTS "audit_logs_login_failed_idx"
  ON "audit_logs" ("created_at")
  WHERE "action" = 'auth.login_failed';
