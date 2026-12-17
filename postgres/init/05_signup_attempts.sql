CREATE TABLE IF NOT EXISTS signup_attempt (
  key text PRIMARY KEY,
  email_hash text NOT NULL,
  lease uuid NOT NULL,
  lease_until timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  subject text
);
CREATE INDEX IF NOT EXISTS signup_attempt_expires_at ON signup_attempt (expires_at);
