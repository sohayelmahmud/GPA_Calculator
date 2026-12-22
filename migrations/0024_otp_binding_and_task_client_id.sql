-- Round 1 audit fixes (backend): OTP purpose/user binding, daily
-- OTP send caps, and task-create idempotency keys.
--
-- Apply BEFORE deploying the matching code. The worker also
-- ensures this schema at runtime as a fallback; if the code has
-- already served traffic, the runtime ensure will have added the
-- columns and the ALTERs below will fail as duplicates — in that
-- case skip this file, the schema is already in place.
--
-- Existing otp_codes rows get purpose/user_id NULL: codes issued
-- before the deploy stop verifying (they expire within 15 minutes
-- and the student just requests a new one).

ALTER TABLE otp_codes ADD COLUMN purpose TEXT;
ALTER TABLE otp_codes ADD COLUMN user_id TEXT;

CREATE TABLE IF NOT EXISTS otp_send_limits (
  key TEXT PRIMARY KEY,
  sends INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);

ALTER TABLE tasks ADD COLUMN client_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client_id
  ON tasks(created_by, client_id) WHERE client_id IS NOT NULL;
