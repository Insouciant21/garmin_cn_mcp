-- Garmin CN MCP D1 Database Schema (SQLite)

CREATE TABLE IF NOT EXISTS activities (
  activity_id TEXT PRIMARY KEY,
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
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activities_start_time ON activities(start_time_utc DESC);
CREATE INDEX IF NOT EXISTS idx_activities_sport_type ON activities(sport_type, start_time_utc DESC);
CREATE INDEX IF NOT EXISTS idx_activities_parent_sport ON activities(parent_sport_type, start_time_utc DESC);

CREATE TABLE IF NOT EXISTS daily_metrics (
  date TEXT PRIMARY KEY,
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
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_metrics_date ON daily_metrics(date DESC);

CREATE TABLE IF NOT EXISTS body_measurements (
  measured_at_utc TEXT PRIMARY KEY,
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
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_body_measurements_date ON body_measurements(date DESC);

CREATE TABLE IF NOT EXISTS gear (
  gear_uuid TEXT PRIMARY KEY,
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
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coach_memory (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  sport_type TEXT,
  activity_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  action_items_json TEXT,
  tags_json TEXT,
  created_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_coach_memory_status_date ON coach_memory(status, date DESC);
CREATE INDEX IF NOT EXISTS idx_coach_memory_category ON coach_memory(category, date DESC);

CREATE TABLE IF NOT EXISTS mcp_event_subscriptions (
  subscription_id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  arguments_hash TEXT NOT NULL,
  callback_url TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  client_id TEXT,
  user_id TEXT,
  expires_at TEXT,
  last_cursor TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_subs_identity
  ON mcp_event_subscriptions(event_name, arguments_hash, callback_url);
CREATE INDEX IF NOT EXISTS idx_mcp_subs_active
  ON mcp_event_subscriptions(event_name, status);

CREATE TABLE IF NOT EXISTS mcp_events_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  event_name TEXT NOT NULL,
  dedup_key TEXT UNIQUE,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_events_name_seq ON mcp_events_log(event_name, seq DESC);

CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_requests (
  id TEXT PRIMARY KEY,
  requested_at TEXT NOT NULL,
  requested_by TEXT,
  lookback_days INTEGER NOT NULL DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'pending',
  completed_at TEXT,
  result_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_requests_status ON sync_requests(status, requested_at DESC);
