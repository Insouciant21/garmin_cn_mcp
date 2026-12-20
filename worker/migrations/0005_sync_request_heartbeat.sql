ALTER TABLE sync_requests ADD COLUMN heartbeat_at TEXT;

UPDATE sync_requests SET heartbeat_at = started_at
WHERE status = 'running' AND heartbeat_at IS NULL;

CREATE INDEX idx_sync_requests_running_heartbeat
  ON sync_requests(status, heartbeat_at);
