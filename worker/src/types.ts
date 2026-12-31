import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;

  // Vars
  MCP_RESOURCE: string;
  MCP_ISSUER: string;
  TIMEZONE: string;
  ALLOW_LOCAL_WEBHOOKS?: string;
  SYNC_AUTH_URL?: string;

  // Secrets
  OWNER_PASSWORD: string;
  COOKIE_ENCRYPTION_KEY: string;
  TOKEN_ENCRYPTION_KEY?: string;
  INGEST_SECRET: string;
  PAT_TOKEN?: string;
}

export interface AuthProps {
  userId: string;
  authMethod: "oauth" | "pat";
  clientId?: string;
}

export interface UserRow {
  user_id: string;
  username: string;
  display_name: string;
  role: "owner" | "member";
  password_hash: string | null;
  timezone: string;
  garmin_is_cn: number;
  garmin_email: string | null;
  garmin_tokens_enc: string | null;
  garmin_token_version: string | null;
  garmin_token_status: string;
  garmin_last_error: string | null;
  garmin_last_sync_at: string | null;
  garmin_consecutive_errors?: number;
  pat_hash: string | null;
  pat_prefix: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface InviteTokenRow {
  token_hash: string;
  token_preview: string;
  label: string;
  note: string | null;
  created_by: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_by_user_id: string | null;
}

export interface ActivityRow {
  user_id: string;
  activity_id: string;
  start_time_utc: string;
  start_time_local: string | null;
  activity_name: string | null;
  sport_type: string;
  parent_sport_type: string | null;
  distance_m: number | null;
  duration_s: number | null;
  moving_duration_s: number | null;
  elapsed_duration_s: number | null;
  avg_speed_mps: number | null;
  max_speed_mps: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  calories: number | null;
  elevation_gain_m: number | null;
  elevation_loss_m: number | null;
  avg_cadence: number | null;
  max_cadence: number | null;
  avg_power_w: number | null;
  max_power_w: number | null;
  normalized_power_w: number | null;
  aerobic_te: number | null;
  anaerobic_te: number | null;
  training_load: number | null;
  vo2max_value: number | null;
  rpe: number | null;
  feel: string | null;
  location_name: string | null;
  device_name: string | null;
  sport_metrics_json: string | null;
  splits_json: string | null;
  hr_zones_json: string | null;
  power_zones_json: string | null;
  exercise_sets_json: string | null;
  weather_json: string | null;
  gear_json: string | null;
  raw_summary_json: string | null;
  workout_event_emitted: number;
  ingested_at: string;
  updated_at: string;
}

export interface DailyMetricRow {
  user_id: string;
  date: string;
  sleep_score: number | null;
  sleep_seconds: number | null;
  deep_sleep_s: number | null;
  light_sleep_s: number | null;
  rem_sleep_s: number | null;
  awake_s: number | null;
  sleep_start_utc: string | null;
  sleep_end_utc: string | null;
  avg_spo2: number | null;
  avg_respiration: number | null;
  hrv_last_night_ms: number | null;
  hrv_weekly_avg_ms: number | null;
  hrv_baseline_low_ms: number | null;
  hrv_baseline_high_ms: number | null;
  hrv_status: string | null;
  resting_hr: number | null;
  min_hr: number | null;
  max_hr: number | null;
  body_battery_high: number | null;
  body_battery_low: number | null;
  body_battery_charged: number | null;
  body_battery_drained: number | null;
  stress_avg: number | null;
  stress_max: number | null;
  training_readiness_score: number | null;
  training_readiness_level: string | null;
  training_status_phrase: string | null;
  acute_load: number | null;
  chronic_load: number | null;
  acwr_ratio: number | null;
  steps: number | null;
  step_goal: number | null;
  floors_climbed: number | null;
  intensity_moderate_min: number | null;
  intensity_vigorous_min: number | null;
  active_calories: number | null;
  total_calories: number | null;
  vo2max_running: number | null;
  vo2max_cycling: number | null;
  endurance_score: number | null;
  hill_score: number | null;
  lactate_threshold_hr: number | null;
  lactate_threshold_speed_mps: number | null;
  raw_json: string | null;
  readiness_event_emitted: number;
  updated_at: string;
}

export interface BodyMeasurementRow {
  user_id: string;
  measured_at_utc: string;
  date: string;
  weight_kg: number | null;
  bmi: number | null;
  body_fat_pct: number | null;
  muscle_mass_kg: number | null;
  bone_mass_kg: number | null;
  body_water_pct: number | null;
  visceral_fat: number | null;
  metabolic_age: number | null;
  source_type: string | null;
  updated_at: string;
}

export interface GearRow {
  user_id: string;
  gear_uuid: string;
  display_name: string;
  brand: string | null;
  model: string | null;
  gear_type: string | null;
  status: string | null;
  date_begin: string | null;
  date_end: string | null;
  max_distance_m: number | null;
  total_distance_m: number | null;
  total_activities: number | null;
  updated_at: string;
}

export interface CoachMemoryRow {
  id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  date: string;
  category: string;
  sport_type: string | null;
  activity_id: string | null;
  status: string;
  title: string;
  content: string;
  action_items_json: string | null;
  tags_json: string | null;
  created_by: string | null;
}

export interface EventSubscriptionRow {
  subscription_id: string;
  user_id: string;
  event_name: string;
  arguments_json: string;
  arguments_hash: string;
  callback_url: string;
  signing_secret: string;
  client_id: string | null;
  expires_at: string | null;
  last_cursor: string | null;
  status: string;
  consecutive_failures: number;
  created_at: string;
  updated_at: string;
}
