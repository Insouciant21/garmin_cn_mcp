ALTER TABLE users ADD COLUMN garmin_token_version TEXT;

UPDATE users
SET garmin_token_version = lower(hex(randomblob(16)))
WHERE garmin_tokens_enc IS NOT NULL AND garmin_token_version IS NULL;

CREATE TABLE login_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  window_started_at TEXT NOT NULL
);

CREATE INDEX idx_login_rate_limits_window
  ON login_rate_limits(window_started_at);
