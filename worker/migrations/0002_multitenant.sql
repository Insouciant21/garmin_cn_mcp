-- 0002_multitenant.sql: Zero-loss upgrade to Family & Friends multi-tenant architecture.
-- All existing single-user data is preserved under user_id = 'owner'.

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member', -- 'owner' | 'member'
  password_hash TEXT,                  -- PBKDF2-SHA256 hash; owner can also use OWNER_PASSWORD env secret
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  garmin_is_cn INTEGER NOT NULL DEFAULT 1,
  garmin_email TEXT,
  garmin_tokens_enc TEXT,              -- AES-256-GCM encrypted garmin_tokens.json
  garmin_token_status TEXT NOT NULL DEFAULT 'unlinked', -- unlinked | ok | auth_expired | rate_limited | error
  garmin_last_error TEXT,
  garmin_last_sync_at TEXT,
  pat_hash TEXT UNIQUE,                -- SHA-256 hash of user's personal access token
  pat_prefix TEXT,                     -- Non-secret prefix for display
  status TEXT NOT NULL DEFAULT 'active', -- active | disabled
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO users (
  user_id, username, display_name, role, timezone, garmin_is_cn,
  garmin_token_status, status, created_at, updated_at
) VALUES (
  'owner', 'owner', 'Owner', 'owner', 'Asia/Shanghai', 1,
  'ok', 'active', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z'
);

CREATE TABLE IF NOT EXISTS invite_tokens (
  token_hash TEXT PRIMARY KEY,
  token_preview TEXT NOT NULL,
  label TEXT NOT NULL,
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by_user_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_invite_tokens_created ON invite_tokens(created_at DESC);

CREATE TABLE IF NOT EXISTS user_sessions (
  session_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);

-- 1. Rebuild activities with composite PK (user_id, activity_id)
CREATE TABLE activities_v2 (
  user_id TEXT NOT NULL,
  activity_id TEXT NOT NULL,
  start_time_utc TEXT NOT NULL,
  start_time_local TEXT,
  activity_name TEXT,
  sport_type TEXT NOT NULL,
  parent_sport_type TEXT,
  distance_m REAL,
  duration_s REAL,
  moving_duration_s REAL,
  elapsed_duration_s REAL,
  avg_speed_mps REAL,
  max_speed_mps REAL,
  avg_hr REAL,
  max_hr REAL,
  calories REAL,
  elevation_gain_m REAL,
  elevation_loss_m REAL,
  avg_cadence REAL,
  max_cadence REAL,
  avg_power_w REAL,
  max_power_w REAL,
  normalized_power_w REAL,
  aerobic_te REAL,
  anaerobic_te REAL,
  training_load REAL,
  vo2max_value REAL,
  rpe REAL,
  feel TEXT,
  location_name TEXT,
  device_name TEXT,
  sport_metrics_json TEXT,
  splits_json TEXT,
  hr_zones_json TEXT,
  power_zones_json TEXT,
  exercise_sets_json TEXT,
  weather_json TEXT,
  gear_json TEXT,
  raw_summary_json TEXT,
  workout_event_emitted INTEGER NOT NULL DEFAULT 0,
  ingested_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, activity_id)
);

INSERT INTO activities_v2
SELECT 'owner',
  activity_id, start_time_utc, start_time_local, activity_name,
  sport_type, parent_sport_type, distance_m, duration_s, moving_duration_s,
  elapsed_duration_s, avg_speed_mps, max_speed_mps, avg_hr, max_hr,
  calories, elevation_gain_m, elevation_loss_m, avg_cadence, max_cadence,
  avg_power_w, max_power_w, normalized_power_w, aerobic_te, anaerobic_te,
  training_load, vo2max_value, rpe, feel, location_name, device_name,
  sport_metrics_json, splits_json, hr_zones_json, power_zones_json,
  exercise_sets_json, weather_json, gear_json, raw_summary_json,
  workout_event_emitted, ingested_at, updated_at
FROM activities;

DROP TABLE activities;
ALTER TABLE activities_v2 RENAME TO activities;

CREATE INDEX idx_activities_user_start ON activities(user_id, start_time_utc DESC);
CREATE INDEX idx_activities_user_sport ON activities(user_id, sport_type, start_time_utc DESC);
CREATE INDEX idx_activities_user_parent ON activities(user_id, parent_sport_type, start_time_utc DESC);

-- 2. Rebuild daily_metrics with composite PK (user_id, date)
CREATE TABLE daily_metrics_v2 (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  sleep_score INTEGER,
  sleep_seconds INTEGER,
  deep_sleep_s INTEGER,
  light_sleep_s INTEGER,
  rem_sleep_s INTEGER,
  awake_s INTEGER,
  sleep_start_utc TEXT,
  sleep_end_utc TEXT,
  avg_spo2 REAL,
  avg_respiration REAL,
  hrv_last_night_ms REAL,
  hrv_weekly_avg_ms REAL,
  hrv_baseline_low_ms REAL,
  hrv_baseline_high_ms REAL,
  hrv_status TEXT,
  resting_hr INTEGER,
  min_hr INTEGER,
  max_hr INTEGER,
  body_battery_high INTEGER,
  body_battery_low INTEGER,
  body_battery_charged INTEGER,
  body_battery_drained INTEGER,
  stress_avg INTEGER,
  stress_max INTEGER,
  training_readiness_score INTEGER,
  training_readiness_level TEXT,
  training_status_phrase TEXT,
  acute_load REAL,
  chronic_load REAL,
  acwr_ratio REAL,
  steps INTEGER,
  step_goal INTEGER,
  floors_climbed REAL,
  intensity_moderate_min INTEGER,
  intensity_vigorous_min INTEGER,
  active_calories REAL,
  total_calories REAL,
  vo2max_running REAL,
  vo2max_cycling REAL,
  endurance_score REAL,
  hill_score REAL,
  lactate_threshold_hr INTEGER,
  lactate_threshold_speed_mps REAL,
  raw_json TEXT,
  readiness_event_emitted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);

INSERT INTO daily_metrics_v2
SELECT 'owner',
  date, sleep_score, sleep_seconds, deep_sleep_s, light_sleep_s, rem_sleep_s, awake_s,
  sleep_start_utc, sleep_end_utc, avg_spo2, avg_respiration,
  hrv_last_night_ms, hrv_weekly_avg_ms, hrv_baseline_low_ms, hrv_baseline_high_ms, hrv_status,
  resting_hr, min_hr, max_hr, body_battery_high, body_battery_low,
  body_battery_charged, body_battery_drained, stress_avg, stress_max,
  training_readiness_score, training_readiness_level, training_status_phrase,
  acute_load, chronic_load, acwr_ratio, steps, step_goal, floors_climbed,
  intensity_moderate_min, intensity_vigorous_min, active_calories, total_calories,
  vo2max_running, vo2max_cycling, endurance_score, hill_score,
  lactate_threshold_hr, lactate_threshold_speed_mps, raw_json,
  readiness_event_emitted, updated_at
FROM daily_metrics;

DROP TABLE daily_metrics;
ALTER TABLE daily_metrics_v2 RENAME TO daily_metrics;

CREATE INDEX idx_daily_metrics_user_date ON daily_metrics(user_id, date DESC);

-- 3. Rebuild body_measurements with composite PK (user_id, measured_at_utc)
CREATE TABLE body_measurements_v2 (
  user_id TEXT NOT NULL,
  measured_at_utc TEXT NOT NULL,
  date TEXT NOT NULL,
  weight_kg REAL,
  bmi REAL,
  body_fat_pct REAL,
  muscle_mass_kg REAL,
  bone_mass_kg REAL,
  body_water_pct REAL,
  visceral_fat REAL,
  metabolic_age INTEGER,
  source_type TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, measured_at_utc)
);

INSERT INTO body_measurements_v2
SELECT 'owner',
  measured_at_utc, date, weight_kg, bmi, body_fat_pct, muscle_mass_kg,
  bone_mass_kg, body_water_pct, visceral_fat, metabolic_age, source_type, updated_at
FROM body_measurements;

DROP TABLE body_measurements;
ALTER TABLE body_measurements_v2 RENAME TO body_measurements;

CREATE INDEX idx_body_measurements_user_date ON body_measurements(user_id, date DESC);

-- 4. Rebuild gear with composite PK (user_id, gear_uuid)
CREATE TABLE gear_v2 (
  user_id TEXT NOT NULL,
  gear_uuid TEXT NOT NULL,
  display_name TEXT NOT NULL,
  brand TEXT,
  model TEXT,
  gear_type TEXT,
  status TEXT,
  date_begin TEXT,
  date_end TEXT,
  max_distance_m REAL,
  total_distance_m REAL,
  total_activities INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, gear_uuid)
);

INSERT INTO gear_v2
SELECT 'owner',
  gear_uuid, display_name, brand, model, gear_type, status,
  date_begin, date_end, max_distance_m, total_distance_m, total_activities, updated_at
FROM gear;

DROP TABLE gear;
ALTER TABLE gear_v2 RENAME TO gear;

-- 5. Add user_id to coach_memory
ALTER TABLE coach_memory ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
CREATE INDEX idx_coach_memory_user_status_date ON coach_memory(user_id, status, date DESC);

-- 6. Rebuild mcp_event_subscriptions with user_id in identity index
CREATE TABLE mcp_event_subscriptions_v2 (
  subscription_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  arguments_hash TEXT NOT NULL,
  callback_url TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  client_id TEXT,
  expires_at TEXT,
  last_cursor TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO mcp_event_subscriptions_v2
SELECT subscription_id, COALESCE(user_id, 'owner'), event_name, arguments_json, arguments_hash,
  callback_url, signing_secret, client_id, expires_at, last_cursor, status,
  consecutive_failures, created_at, updated_at
FROM mcp_event_subscriptions;

DROP TABLE mcp_event_subscriptions;
ALTER TABLE mcp_event_subscriptions_v2 RENAME TO mcp_event_subscriptions;

CREATE UNIQUE INDEX idx_mcp_subs_user_identity
  ON mcp_event_subscriptions(user_id, event_name, arguments_hash, callback_url);
CREATE INDEX idx_mcp_subs_user_active
  ON mcp_event_subscriptions(user_id, event_name, status);

-- 7. Rebuild mcp_events_log with user_id + per-user dedup_key
CREATE TABLE mcp_events_log_v2 (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  event_name TEXT NOT NULL,
  dedup_key TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT INTO mcp_events_log_v2 (seq, user_id, event_id, event_name, dedup_key, payload_json, created_at)
SELECT seq, 'owner', event_id, event_name, dedup_key, payload_json, created_at
FROM mcp_events_log;

DROP TABLE mcp_events_log;
ALTER TABLE mcp_events_log_v2 RENAME TO mcp_events_log;

CREATE UNIQUE INDEX idx_mcp_events_user_dedup ON mcp_events_log(user_id, dedup_key) WHERE dedup_key IS NOT NULL;
CREATE INDEX idx_mcp_events_user_name_seq ON mcp_events_log(user_id, event_name, seq DESC);

-- 8. Add user_id and job_type to sync_requests
ALTER TABLE sync_requests ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE sync_requests ADD COLUMN job_type TEXT NOT NULL DEFAULT 'incremental';
CREATE INDEX idx_sync_requests_user_status ON sync_requests(user_id, status, requested_at DESC);
