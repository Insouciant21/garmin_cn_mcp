ALTER TABLE sync_requests ADD COLUMN started_at TEXT;

UPDATE sync_requests SET started_at = requested_at
WHERE status = 'running' AND started_at IS NULL;

CREATE INDEX idx_sync_requests_running_started
  ON sync_requests(status, started_at);
