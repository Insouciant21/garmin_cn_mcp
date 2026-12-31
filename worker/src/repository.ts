import { z } from "zod";
import {
  computeAerobicDecoupling,
  computeTrainingLoadAnalytics,
  detectTrainingAlerts,
  formatPaceOrSpeed,
  safeJsonParse,
  summarizeHrZones,
  type SplitItem,
  type ZoneItem,
} from "./analytics";
import { randomId } from "./crypto";
import { currentGarminBinding } from "./users";
import type {
  ActivityRow,
  BodyMeasurementRow,
  CoachMemoryRow,
  DailyMetricRow,
  GearRow,
  UserRow,
} from "./types";

export const ActivityInputSchema = z.object({
  activity_id: z.string().min(1),
  start_time_utc: z.string().min(1),
  start_time_local: z.string().nullable().optional(),
  activity_name: z.string().nullable().optional(),
  sport_type: z.string().min(1),
  parent_sport_type: z.string().nullable().optional(),
  distance_m: z.number().nullable().optional(),
  duration_s: z.number().nullable().optional(),
  moving_duration_s: z.number().nullable().optional(),
  elapsed_duration_s: z.number().nullable().optional(),
  avg_speed_mps: z.number().nullable().optional(),
  max_speed_mps: z.number().nullable().optional(),
  avg_hr: z.number().nullable().optional(),
  max_hr: z.number().nullable().optional(),
  calories: z.number().nullable().optional(),
  elevation_gain_m: z.number().nullable().optional(),
  elevation_loss_m: z.number().nullable().optional(),
  avg_cadence: z.number().nullable().optional(),
  max_cadence: z.number().nullable().optional(),
  avg_power_w: z.number().nullable().optional(),
  max_power_w: z.number().nullable().optional(),
  normalized_power_w: z.number().nullable().optional(),
  aerobic_te: z.number().nullable().optional(),
  anaerobic_te: z.number().nullable().optional(),
  training_load: z.number().nullable().optional(),
  vo2max_value: z.number().nullable().optional(),
  rpe: z.number().nullable().optional(),
  feel: z.string().nullable().optional(),
  location_name: z.string().nullable().optional(),
  device_name: z.string().nullable().optional(),
  sport_metrics: z.record(z.unknown()).default({}),
  splits: z.array(z.record(z.unknown())).default([]),
  hr_zones: z.array(z.record(z.unknown())).default([]),
  power_zones: z.array(z.record(z.unknown())).default([]),
  exercise_sets: z.array(z.record(z.unknown())).default([]),
  weather: z.record(z.unknown()).nullable().optional(),
  gear: z.array(z.record(z.unknown())).default([]),
  raw_summary: z.record(z.unknown()).default({}),
});

export const DailyMetricInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sleep_score: z.number().int().nullable().optional(),
  sleep_seconds: z.number().int().nullable().optional(),
  deep_sleep_s: z.number().int().nullable().optional(),
  light_sleep_s: z.number().int().nullable().optional(),
  rem_sleep_s: z.number().int().nullable().optional(),
  awake_s: z.number().int().nullable().optional(),
  sleep_start_utc: z.string().nullable().optional(),
  sleep_end_utc: z.string().nullable().optional(),
  avg_spo2: z.number().nullable().optional(),
  avg_respiration: z.number().nullable().optional(),
  hrv_last_night_ms: z.number().nullable().optional(),
  hrv_weekly_avg_ms: z.number().nullable().optional(),
  hrv_baseline_low_ms: z.number().nullable().optional(),
  hrv_baseline_high_ms: z.number().nullable().optional(),
  hrv_status: z.string().nullable().optional(),
  resting_hr: z.number().int().nullable().optional(),
  min_hr: z.number().int().nullable().optional(),
  max_hr: z.number().int().nullable().optional(),
  body_battery_high: z.number().int().nullable().optional(),
  body_battery_low: z.number().int().nullable().optional(),
  body_battery_charged: z.number().int().nullable().optional(),
  body_battery_drained: z.number().int().nullable().optional(),
  stress_avg: z.number().int().nullable().optional(),
  stress_max: z.number().int().nullable().optional(),
  training_readiness_score: z.number().int().nullable().optional(),
  training_readiness_level: z.string().nullable().optional(),
  training_status_phrase: z.string().nullable().optional(),
  acute_load: z.number().nullable().optional(),
  chronic_load: z.number().nullable().optional(),
  acwr_ratio: z.number().nullable().optional(),
  steps: z.number().int().nullable().optional(),
  step_goal: z.number().int().nullable().optional(),
  floors_climbed: z.number().nullable().optional(),
  intensity_moderate_min: z.number().int().nullable().optional(),
  intensity_vigorous_min: z.number().int().nullable().optional(),
  active_calories: z.number().nullable().optional(),
  total_calories: z.number().nullable().optional(),
  vo2max_running: z.number().nullable().optional(),
  vo2max_cycling: z.number().nullable().optional(),
  endurance_score: z.number().nullable().optional(),
  hill_score: z.number().nullable().optional(),
  lactate_threshold_hr: z.number().int().nullable().optional(),
  lactate_threshold_speed_mps: z.number().nullable().optional(),
  raw: z.record(z.unknown()).default({}),
});

export const BodyMeasurementInputSchema = z.object({
  measured_at_utc: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weight_kg: z.number().nullable().optional(),
  bmi: z.number().nullable().optional(),
  body_fat_pct: z.number().nullable().optional(),
  muscle_mass_kg: z.number().nullable().optional(),
  bone_mass_kg: z.number().nullable().optional(),
  body_water_pct: z.number().nullable().optional(),
  visceral_fat: z.number().nullable().optional(),
  metabolic_age: z.number().int().nullable().optional(),
  source_type: z.string().nullable().optional(),
});

export const GearInputSchema = z.object({
  gear_uuid: z.string().min(1),
  display_name: z.string().min(1),
  brand: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  gear_type: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  date_begin: z.string().nullable().optional(),
  date_end: z.string().nullable().optional(),
  max_distance_m: z.number().nullable().optional(),
  total_distance_m: z.number().nullable().optional(),
  total_activities: z.number().int().nullable().optional(),
});

export const IngestBatchSchema = z.object({
  user_id: z.string().min(1).default("owner"),
  syncer_version: z.string().default("0.2.0"),
  synced_at: z.string().min(1),
  token_status: z.string().default("ok"),
  is_backfill: z.boolean().default(false),
  sync_request_id: z.string().min(1).nullable().optional(),
  refreshed_tokens_json: z.string().nullable().optional(),
  token_version: z.string().max(128).nullable().optional(),
  activities: z.array(ActivityInputSchema).default([]),
  daily_metrics: z.array(DailyMetricInputSchema).default([]),
  body_measurements: z.array(BodyMeasurementInputSchema).default([]),
  gear: z.array(GearInputSchema).default([]),
});

export type IngestBatchInput = z.infer<typeof IngestBatchSchema>;

export function getLocalDateString(tz: string, date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date);
}

const expiredLease = `(julianday(COALESCE(heartbeat_at, started_at)) <= julianday('now', '-1 day')
  OR julianday(started_at) <= julianday('now', '-7 days'))`;

export function expireSyncRequests(db: D1Database) {
  return db.prepare(`UPDATE sync_requests SET status = 'failed', completed_at = ?, result_json = ?
    WHERE status = 'running' AND ${expiredLease}`)
    .bind(new Date().toISOString(), JSON.stringify({ error: "Sync request lease expired" }));
}

export async function upsertIngestBatch(
  db: D1Database,
  batch: IngestBatchInput,
  tz: string,
  refresh?: { encrypted: string; version: string },
) {
  const userId = batch.user_id || "owner";
  const nowIso = new Date().toISOString();
  const newActivityIds: string[] = [];
  const writes: D1PreparedStatement[] = [];
  const binding = `EXISTS (SELECT 1 FROM users WHERE user_id = ? AND ${currentGarminBinding})`;
  const bindingArgs = [userId, batch.token_version ?? null];
  let guard = binding;
  const leaseArgs = [...bindingArgs];
  if (batch.sync_request_id) {
    writes.push(expireSyncRequests(db));
    writes.push(db.prepare(`UPDATE sync_requests SET status = 'failed', completed_at = ?, result_json = ?
      WHERE id = ? AND user_id = ? AND status = 'running' AND NOT ${binding}`)
      .bind(nowIso, JSON.stringify({ error: "Garmin binding changed" }), batch.sync_request_id, userId, ...bindingArgs));
    guard += " AND EXISTS (SELECT 1 FROM sync_requests WHERE id = ? AND user_id = ? AND status = 'running')";
    leaseArgs.push(batch.sync_request_id, userId);
  }

  for (const act of batch.activities) {
    const existing = await db
      .prepare(
        "SELECT activity_id, workout_event_emitted FROM activities WHERE user_id = ? AND activity_id = ?",
      )
      .bind(userId, act.activity_id)
      .first<{ activity_id: string; workout_event_emitted: number }>();

    const isNew = !existing;
    const emittedFlag = existing ? existing.workout_event_emitted : batch.is_backfill ? 1 : 0;

    writes.push(db
      .prepare(
        `INSERT INTO activities (
          user_id, activity_id, start_time_utc, start_time_local, activity_name,
          sport_type, parent_sport_type, distance_m, duration_s, moving_duration_s,
          elapsed_duration_s, avg_speed_mps, max_speed_mps, avg_hr, max_hr,
          calories, elevation_gain_m, elevation_loss_m, avg_cadence, max_cadence,
          avg_power_w, max_power_w, normalized_power_w, aerobic_te, anaerobic_te,
          training_load, vo2max_value, rpe, feel, location_name, device_name,
          sport_metrics_json, splits_json, hr_zones_json, power_zones_json,
          exercise_sets_json, weather_json, gear_json, raw_summary_json,
          workout_event_emitted, ingested_at, updated_at
        ) SELECT
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${guard}
        ON CONFLICT(user_id, activity_id) DO UPDATE SET
          start_time_utc = excluded.start_time_utc,
          start_time_local = excluded.start_time_local,
          activity_name = excluded.activity_name,
          sport_type = excluded.sport_type,
          parent_sport_type = excluded.parent_sport_type,
          distance_m = excluded.distance_m,
          duration_s = excluded.duration_s,
          moving_duration_s = excluded.moving_duration_s,
          elapsed_duration_s = excluded.elapsed_duration_s,
          avg_speed_mps = excluded.avg_speed_mps,
          max_speed_mps = excluded.max_speed_mps,
          avg_hr = excluded.avg_hr,
          max_hr = excluded.max_hr,
          calories = excluded.calories,
          elevation_gain_m = excluded.elevation_gain_m,
          elevation_loss_m = excluded.elevation_loss_m,
          avg_cadence = excluded.avg_cadence,
          max_cadence = excluded.max_cadence,
          avg_power_w = excluded.avg_power_w,
          max_power_w = excluded.max_power_w,
          normalized_power_w = excluded.normalized_power_w,
          aerobic_te = excluded.aerobic_te,
          anaerobic_te = excluded.anaerobic_te,
          training_load = excluded.training_load,
          vo2max_value = excluded.vo2max_value,
          rpe = excluded.rpe,
          feel = excluded.feel,
          location_name = excluded.location_name,
          device_name = excluded.device_name,
          sport_metrics_json = excluded.sport_metrics_json,
          splits_json = excluded.splits_json,
          hr_zones_json = excluded.hr_zones_json,
          power_zones_json = excluded.power_zones_json,
          exercise_sets_json = excluded.exercise_sets_json,
          weather_json = excluded.weather_json,
          gear_json = excluded.gear_json,
          raw_summary_json = excluded.raw_summary_json,
          updated_at = excluded.updated_at`,
      )
      .bind(
        userId,
        act.activity_id,
        act.start_time_utc,
        act.start_time_local ?? null,
        act.activity_name ?? null,
        act.sport_type,
        act.parent_sport_type ?? null,
        act.distance_m ?? null,
        act.duration_s ?? null,
        act.moving_duration_s ?? null,
        act.elapsed_duration_s ?? null,
        act.avg_speed_mps ?? null,
        act.max_speed_mps ?? null,
        act.avg_hr ?? null,
        act.max_hr ?? null,
        act.calories ?? null,
        act.elevation_gain_m ?? null,
        act.elevation_loss_m ?? null,
        act.avg_cadence ?? null,
        act.max_cadence ?? null,
        act.avg_power_w ?? null,
        act.max_power_w ?? null,
        act.normalized_power_w ?? null,
        act.aerobic_te ?? null,
        act.anaerobic_te ?? null,
        act.training_load ?? null,
        act.vo2max_value ?? null,
        act.rpe ?? null,
        act.feel ?? null,
        act.location_name ?? null,
        act.device_name ?? null,
        JSON.stringify(act.sport_metrics),
        JSON.stringify(act.splits),
        JSON.stringify(act.hr_zones),
        JSON.stringify(act.power_zones),
        JSON.stringify(act.exercise_sets),
        act.weather ? JSON.stringify(act.weather) : null,
        JSON.stringify(act.gear),
        JSON.stringify(act.raw_summary),
        emittedFlag,
        nowIso,
        nowIso,
        ...leaseArgs,
      ));

    if (isNew && !batch.is_backfill) {
      newActivityIds.push(act.activity_id);
    }
  }

  const todayLocal = getLocalDateString(tz);
  const newlyReadyDailyDates: string[] = [];

  for (const dm of batch.daily_metrics) {
    const existing = await db
      .prepare(
        "SELECT date, readiness_event_emitted FROM daily_metrics WHERE user_id = ? AND date = ?",
      )
      .bind(userId, dm.date)
      .first<{ date: string; readiness_event_emitted: number }>();

    const alreadyEmitted = existing?.readiness_event_emitted === 1;
    const hasMorningReadiness =
      dm.sleep_seconds !== null &&
      dm.sleep_seconds !== undefined &&
      dm.sleep_seconds > 0 &&
      (dm.hrv_last_night_ms !== null ||
        dm.sleep_score !== null ||
        dm.training_readiness_score !== null);

    const shouldEmit =
      !batch.is_backfill && !alreadyEmitted && hasMorningReadiness && dm.date === todayLocal;
    const emittedFlag = alreadyEmitted || batch.is_backfill ? 1 : 0;

    writes.push(db
      .prepare(
        `INSERT INTO daily_metrics (
          user_id, date, sleep_score, sleep_seconds, deep_sleep_s, light_sleep_s, rem_sleep_s, awake_s,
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
        ) SELECT
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${guard}
        ON CONFLICT(user_id, date) DO UPDATE SET
          sleep_score = COALESCE(excluded.sleep_score, daily_metrics.sleep_score),
          sleep_seconds = COALESCE(excluded.sleep_seconds, daily_metrics.sleep_seconds),
          deep_sleep_s = COALESCE(excluded.deep_sleep_s, daily_metrics.deep_sleep_s),
          light_sleep_s = COALESCE(excluded.light_sleep_s, daily_metrics.light_sleep_s),
          rem_sleep_s = COALESCE(excluded.rem_sleep_s, daily_metrics.rem_sleep_s),
          awake_s = COALESCE(excluded.awake_s, daily_metrics.awake_s),
          sleep_start_utc = COALESCE(excluded.sleep_start_utc, daily_metrics.sleep_start_utc),
          sleep_end_utc = COALESCE(excluded.sleep_end_utc, daily_metrics.sleep_end_utc),
          avg_spo2 = COALESCE(excluded.avg_spo2, daily_metrics.avg_spo2),
          avg_respiration = COALESCE(excluded.avg_respiration, daily_metrics.avg_respiration),
          hrv_last_night_ms = COALESCE(excluded.hrv_last_night_ms, daily_metrics.hrv_last_night_ms),
          hrv_weekly_avg_ms = COALESCE(excluded.hrv_weekly_avg_ms, daily_metrics.hrv_weekly_avg_ms),
          hrv_baseline_low_ms = COALESCE(excluded.hrv_baseline_low_ms, daily_metrics.hrv_baseline_low_ms),
          hrv_baseline_high_ms = COALESCE(excluded.hrv_baseline_high_ms, daily_metrics.hrv_baseline_high_ms),
          hrv_status = COALESCE(excluded.hrv_status, daily_metrics.hrv_status),
          resting_hr = COALESCE(excluded.resting_hr, daily_metrics.resting_hr),
          min_hr = COALESCE(excluded.min_hr, daily_metrics.min_hr),
          max_hr = COALESCE(excluded.max_hr, daily_metrics.max_hr),
          body_battery_high = COALESCE(excluded.body_battery_high, daily_metrics.body_battery_high),
          body_battery_low = COALESCE(excluded.body_battery_low, daily_metrics.body_battery_low),
          body_battery_charged = COALESCE(excluded.body_battery_charged, daily_metrics.body_battery_charged),
          body_battery_drained = COALESCE(excluded.body_battery_drained, daily_metrics.body_battery_drained),
          stress_avg = COALESCE(excluded.stress_avg, daily_metrics.stress_avg),
          stress_max = COALESCE(excluded.stress_max, daily_metrics.stress_max),
          training_readiness_score = COALESCE(excluded.training_readiness_score, daily_metrics.training_readiness_score),
          training_readiness_level = COALESCE(excluded.training_readiness_level, daily_metrics.training_readiness_level),
          training_status_phrase = COALESCE(excluded.training_status_phrase, daily_metrics.training_status_phrase),
          acute_load = COALESCE(excluded.acute_load, daily_metrics.acute_load),
          chronic_load = COALESCE(excluded.chronic_load, daily_metrics.chronic_load),
          acwr_ratio = COALESCE(excluded.acwr_ratio, daily_metrics.acwr_ratio),
          steps = COALESCE(excluded.steps, daily_metrics.steps),
          step_goal = COALESCE(excluded.step_goal, daily_metrics.step_goal),
          floors_climbed = COALESCE(excluded.floors_climbed, daily_metrics.floors_climbed),
          intensity_moderate_min = COALESCE(excluded.intensity_moderate_min, daily_metrics.intensity_moderate_min),
          intensity_vigorous_min = COALESCE(excluded.intensity_vigorous_min, daily_metrics.intensity_vigorous_min),
          active_calories = COALESCE(excluded.active_calories, daily_metrics.active_calories),
          total_calories = COALESCE(excluded.total_calories, daily_metrics.total_calories),
          vo2max_running = COALESCE(excluded.vo2max_running, daily_metrics.vo2max_running),
          vo2max_cycling = COALESCE(excluded.vo2max_cycling, daily_metrics.vo2max_cycling),
          endurance_score = COALESCE(excluded.endurance_score, daily_metrics.endurance_score),
          hill_score = COALESCE(excluded.hill_score, daily_metrics.hill_score),
          lactate_threshold_hr = COALESCE(excluded.lactate_threshold_hr, daily_metrics.lactate_threshold_hr),
          lactate_threshold_speed_mps = COALESCE(excluded.lactate_threshold_speed_mps, daily_metrics.lactate_threshold_speed_mps),
          raw_json = CASE
            WHEN excluded.raw_json IS NULL OR excluded.raw_json = '{}' THEN daily_metrics.raw_json
            ELSE excluded.raw_json
          END,
          updated_at = excluded.updated_at`,
      )
      .bind(
        userId,
        dm.date,
        dm.sleep_score ?? null,
        dm.sleep_seconds ?? null,
        dm.deep_sleep_s ?? null,
        dm.light_sleep_s ?? null,
        dm.rem_sleep_s ?? null,
        dm.awake_s ?? null,
        dm.sleep_start_utc ?? null,
        dm.sleep_end_utc ?? null,
        dm.avg_spo2 ?? null,
        dm.avg_respiration ?? null,
        dm.hrv_last_night_ms ?? null,
        dm.hrv_weekly_avg_ms ?? null,
        dm.hrv_baseline_low_ms ?? null,
        dm.hrv_baseline_high_ms ?? null,
        dm.hrv_status ?? null,
        dm.resting_hr ?? null,
        dm.min_hr ?? null,
        dm.max_hr ?? null,
        dm.body_battery_high ?? null,
        dm.body_battery_low ?? null,
        dm.body_battery_charged ?? null,
        dm.body_battery_drained ?? null,
        dm.stress_avg ?? null,
        dm.stress_max ?? null,
        dm.training_readiness_score ?? null,
        dm.training_readiness_level ?? null,
        dm.training_status_phrase ?? null,
        dm.acute_load ?? null,
        dm.chronic_load ?? null,
        dm.acwr_ratio ?? null,
        dm.steps ?? null,
        dm.step_goal ?? null,
        dm.floors_climbed ?? null,
        dm.intensity_moderate_min ?? null,
        dm.intensity_vigorous_min ?? null,
        dm.active_calories ?? null,
        dm.total_calories ?? null,
        dm.vo2max_running ?? null,
        dm.vo2max_cycling ?? null,
        dm.endurance_score ?? null,
        dm.hill_score ?? null,
        dm.lactate_threshold_hr ?? null,
        dm.lactate_threshold_speed_mps ?? null,
        JSON.stringify(dm.raw),
        emittedFlag,
        nowIso,
        ...leaseArgs,
      ));

    if (shouldEmit) {
      newlyReadyDailyDates.push(dm.date);
    }
  }

  for (const bm of batch.body_measurements) {
    writes.push(db
      .prepare(
        `INSERT INTO body_measurements (
          user_id, measured_at_utc, date, weight_kg, bmi, body_fat_pct, muscle_mass_kg,
          bone_mass_kg, body_water_pct, visceral_fat, metabolic_age, source_type, updated_at
        ) SELECT
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${guard}
        ON CONFLICT(user_id, measured_at_utc) DO UPDATE SET
          weight_kg = excluded.weight_kg,
          bmi = excluded.bmi,
          body_fat_pct = excluded.body_fat_pct,
          muscle_mass_kg = excluded.muscle_mass_kg,
          bone_mass_kg = excluded.bone_mass_kg,
          body_water_pct = excluded.body_water_pct,
          visceral_fat = excluded.visceral_fat,
          metabolic_age = excluded.metabolic_age,
          source_type = excluded.source_type,
          updated_at = excluded.updated_at`,
      )
      .bind(
        userId,
        bm.measured_at_utc,
        bm.date,
        bm.weight_kg ?? null,
        bm.bmi ?? null,
        bm.body_fat_pct ?? null,
        bm.muscle_mass_kg ?? null,
        bm.bone_mass_kg ?? null,
        bm.body_water_pct ?? null,
        bm.visceral_fat ?? null,
        bm.metabolic_age ?? null,
        bm.source_type ?? null,
        nowIso,
        ...leaseArgs,
      ));
  }

  for (const g of batch.gear) {
    writes.push(db
      .prepare(
        `INSERT INTO gear (
          user_id, gear_uuid, display_name, brand, model, gear_type, status,
          date_begin, date_end, max_distance_m, total_distance_m, total_activities, updated_at
        ) SELECT
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${guard}
        ON CONFLICT(user_id, gear_uuid) DO UPDATE SET
          display_name = excluded.display_name,
          brand = excluded.brand,
          model = excluded.model,
          gear_type = excluded.gear_type,
          status = excluded.status,
          date_begin = excluded.date_begin,
          date_end = excluded.date_end,
          max_distance_m = excluded.max_distance_m,
          total_distance_m = excluded.total_distance_m,
          total_activities = excluded.total_activities,
          updated_at = excluded.updated_at`,
      )
      .bind(
        userId,
        g.gear_uuid,
        g.display_name,
        g.brand ?? null,
        g.model ?? null,
        g.gear_type ?? null,
        g.status ?? null,
        g.date_begin ?? null,
        g.date_end ?? null,
        g.max_distance_m ?? null,
        g.total_distance_m ?? null,
        g.total_activities ?? null,
        nowIso,
        ...leaseArgs,
      ));
  }

  const healthIndex = writes.length;
  writes.push(db
    .prepare(
      `UPDATE users
       SET garmin_token_status = ?, garmin_last_error = NULL, garmin_consecutive_errors = 0, garmin_last_sync_at = ?, updated_at = ?
       WHERE user_id = ? AND ${guard}`,
    )
    .bind(batch.token_status, batch.synced_at, nowIso, userId, ...leaseArgs));

  const refreshIndex = writes.length;
  if (refresh) {
    writes.push(db.prepare(`UPDATE users SET garmin_tokens_enc = ?, garmin_token_version = ?
      WHERE user_id = ? AND ${guard}`)
      .bind(refresh.encrypted, refresh.version, userId, ...leaseArgs));
  }

  if (batch.sync_request_id && !batch.is_backfill) {
    writes.push(db
      .prepare(
        `UPDATE sync_requests
         SET status = 'completed', completed_at = ?, result_json = ?
         WHERE id = ? AND user_id = ? AND status = 'running'`,
      )
      .bind(
        nowIso,
        JSON.stringify({
          new_activities: newActivityIds.length,
          daily_rows: batch.daily_metrics.length,
        }),
        batch.sync_request_id,
        userId,
      ));
  }

  const results = await db.batch(writes);
  if (!results[healthIndex]?.meta.changes) return null;
  const alerts = batch.is_backfill ? [] : await evaluateRecentAlerts(db, userId);

  return {
    userId,
    tokenVersion: refresh && results[refreshIndex]?.meta.changes ? refresh.version : undefined,
    upserted: {
      activities: batch.activities.length,
      new_activities: newActivityIds.length,
      daily_metrics: batch.daily_metrics.length,
      body_measurements: batch.body_measurements.length,
      gear: batch.gear.length,
    },
    newActivityIds,
    newlyReadyDailyDates,
    alerts,
  };
}

export async function evaluateRecentAlerts(db: D1Database, userId: string) {
  const dailyRes = await db
    .prepare("SELECT * FROM daily_metrics WHERE user_id = ? ORDER BY date DESC LIMIT 21")
    .bind(userId)
    .all<DailyMetricRow>();
  const gearRes = await db
    .prepare("SELECT * FROM gear WHERE user_id = ?")
    .bind(userId)
    .all<GearRow>();
  return detectTrainingAlerts(dailyRes.results ?? [], gearRes.results ?? []);
}

export async function getKnownActivityIds(
  db: D1Database,
  userId: string,
  limit = 100,
): Promise<string[]> {
  const res = await db
    .prepare("SELECT activity_id FROM activities WHERE user_id = ? ORDER BY start_time_utc DESC LIMIT ?")
    .bind(userId, Math.min(1000, Math.max(1, limit)))
    .all<{ activity_id: string }>();
  return (res.results ?? []).map((r) => r.activity_id);
}

export async function getKnownDailyDates(
  db: D1Database,
  userId: string,
  limit = 400,
): Promise<string[]> {
  const res = await db
    .prepare("SELECT date FROM daily_metrics WHERE user_id = ? ORDER BY date DESC LIMIT ?")
    .bind(userId, Math.min(1000, Math.max(1, limit)))
    .all<{ date: string }>();
  return (res.results ?? []).map((r) => r.date);
}

export async function enqueueSyncRequest(
  db: D1Database,
  userId: string,
  requestedBy: string,
  lookbackDays = 2,
  jobType: "incremental" | "backfill" = "incremental",
) {
  await expireSyncRequests(db).run();
  const existing = await db
    .prepare(
      `SELECT id, user_id, job_type, requested_at, lookback_days, status
       FROM sync_requests
       WHERE user_id = ? AND job_type = ? AND status IN ('pending', 'running')
       ORDER BY requested_at DESC LIMIT 1`,
    )
    .bind(userId, jobType)
    .first<{
      id: string;
      user_id: string;
      job_type: string;
      requested_at: string;
      lookback_days: number;
      status: string;
    }>();
  if (existing) {
    return { ...existing, deduplicated: true };
  }
  const id = randomId("sync");
  const nowIso = new Date().toISOString();
  const maxDays = jobType === "backfill" ? 365 : 30;
  const clampedDays = Math.min(maxDays, Math.max(1, lookbackDays));
  await db
    .prepare(
      `INSERT INTO sync_requests (id, user_id, job_type, requested_at, requested_by, lookback_days, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
    )
    .bind(id, userId, jobType, nowIso, requestedBy, clampedDays)
    .run();
  return {
    id,
    user_id: userId,
    job_type: jobType,
    requested_at: nowIso,
    lookback_days: clampedDays,
    status: "pending",
    deduplicated: false,
  };
}

export async function claimNextSyncRequest(db: D1Database) {
  const nowIso = new Date().toISOString();
  return db
    .prepare(
      `UPDATE sync_requests SET status = 'running', started_at = ?, heartbeat_at = ?
       WHERE id = (SELECT id FROM sync_requests WHERE status = 'pending' ORDER BY requested_at ASC LIMIT 1)
         AND status = 'pending'
       RETURNING id, user_id, job_type, requested_at, lookback_days`,
    )
    .bind(nowIso, nowIso)
    .first<{
      id: string;
      user_id: string;
      job_type: string;
      requested_at: string;
      lookback_days: number;
    }>();
}

export async function heartbeatSyncRequest(db: D1Database, id: string): Promise<boolean> {
  const results = await db.batch([
    expireSyncRequests(db),
    db.prepare("UPDATE sync_requests SET heartbeat_at = ? WHERE id = ? AND status = 'running'")
      .bind(new Date().toISOString(), id),
  ]);
  return Boolean(results[1]?.meta.changes);
}

export async function isSyncRequestActive(
  db: D1Database,
  id: string,
  userId: string,
): Promise<boolean> {
  const active = await db
    .prepare(`SELECT 1 AS active FROM sync_requests WHERE id = ? AND user_id = ? AND status = 'running' AND NOT ${expiredLease}`)
    .bind(id, userId)
    .first<{ active: number }>();
  return active !== null;
}

export async function completeSyncRequest(
  db: D1Database,
  id: string,
  status: "completed" | "failed",
  result: unknown,
) {
  const nowIso = new Date().toISOString();
  const results = await db.batch([
    expireSyncRequests(db),
    db.prepare("UPDATE sync_requests SET status = ?, completed_at = ?, result_json = ? WHERE id = ? AND status = 'running'")
      .bind(status, nowIso, JSON.stringify(result ?? {}), id),
  ]);
  return Boolean(results[1]?.meta.changes);
}

export async function getDailyReadiness(db: D1Database, userId: string, dateStr: string) {
  const row = await db
    .prepare("SELECT * FROM daily_metrics WHERE user_id = ? AND date = ?")
    .bind(userId, dateStr)
    .first<DailyMetricRow>();

  const recent7 = await db
    .prepare(
      `SELECT date, sleep_score, sleep_seconds, hrv_last_night_ms, resting_hr, training_readiness_score
       FROM daily_metrics
       WHERE user_id = ? AND date <= ?
       ORDER BY date DESC LIMIT 7`,
    )
    .bind(userId, dateStr)
    .all<Partial<DailyMetricRow>>();

  const hrvVals = (recent7.results ?? [])
    .map((d) => d.hrv_last_night_ms)
    .filter((v): v is number => typeof v === "number");
  const rhrVals = (recent7.results ?? [])
    .map((d) => d.resting_hr)
    .filter((v): v is number => typeof v === "number");

  if (!row) {
    return {
      date: dateStr,
      found: false,
      message: `No daily metrics synced for ${dateStr} yet.`,
      recent_available_dates: (recent7.results ?? []).map((r) => r.date),
    };
  }

  return {
    date: row.date,
    found: true,
    sleep: {
      score: row.sleep_score,
      total_hours: row.sleep_seconds ? Number((row.sleep_seconds / 3600).toFixed(2)) : null,
      deep_min: row.deep_sleep_s ? Math.round(row.deep_sleep_s / 60) : null,
      light_min: row.light_sleep_s ? Math.round(row.light_sleep_s / 60) : null,
      rem_min: row.rem_sleep_s ? Math.round(row.rem_sleep_s / 60) : null,
      awake_min: row.awake_s ? Math.round(row.awake_s / 60) : null,
      start_utc: row.sleep_start_utc,
      end_utc: row.sleep_end_utc,
      avg_spo2: row.avg_spo2,
      avg_respiration: row.avg_respiration,
    },
    hrv: {
      last_night_ms: row.hrv_last_night_ms,
      weekly_avg_ms: row.hrv_weekly_avg_ms,
      baseline_range_ms:
        row.hrv_baseline_low_ms !== null && row.hrv_baseline_high_ms !== null
          ? [row.hrv_baseline_low_ms, row.hrv_baseline_high_ms]
          : null,
      status: row.hrv_status,
      rolling_7d_avg_ms:
        hrvVals.length > 0
          ? Number((hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length).toFixed(1))
          : null,
    },
    cardiovascular: {
      resting_hr: row.resting_hr,
      rolling_7d_rhr:
        rhrVals.length > 0
          ? Number((rhrVals.reduce((a, b) => a + b, 0) / rhrVals.length).toFixed(1))
          : null,
      min_hr: row.min_hr,
      max_hr: row.max_hr,
    },
    energy_and_stress: {
      body_battery_high: row.body_battery_high,
      body_battery_low: row.body_battery_low,
      body_battery_charged: row.body_battery_charged,
      body_battery_drained: row.body_battery_drained,
      stress_avg: row.stress_avg,
      stress_max: row.stress_max,
    },
    training: {
      readiness_score: row.training_readiness_score,
      readiness_level: row.training_readiness_level,
      status_phrase: row.training_status_phrase,
      acute_load: row.acute_load,
      chronic_load: row.chronic_load,
      acwr_ratio: row.acwr_ratio,
    },
    daily_activity: {
      steps: row.steps,
      step_goal: row.step_goal,
      floors_climbed: row.floors_climbed,
      intensity_moderate_min: row.intensity_moderate_min,
      intensity_vigorous_min: row.intensity_vigorous_min,
      active_calories: row.active_calories,
    },
    updated_at: row.updated_at,
  };
}

export async function listActivities(
  db: D1Database,
  userId: string,
  filters: {
    start_date?: string;
    end_date?: string;
    sport_type?: string;
    parent_sport_type?: string;
    limit?: number;
  },
) {
  const where: string[] = ["user_id = ?"];
  const binds: unknown[] = [userId];

  if (filters.start_date) {
    where.push("COALESCE(substr(start_time_local, 1, 10), substr(start_time_utc, 1, 10)) >= ?");
    binds.push(filters.start_date);
  }
  if (filters.end_date) {
    where.push("COALESCE(substr(start_time_local, 1, 10), substr(start_time_utc, 1, 10)) <= ?");
    binds.push(filters.end_date);
  }
  if (filters.sport_type) {
    where.push("LOWER(sport_type) = LOWER(?)");
    binds.push(filters.sport_type);
  }
  if (filters.parent_sport_type) {
    where.push("LOWER(parent_sport_type) = LOWER(?)");
    binds.push(filters.parent_sport_type);
  }

  const limit = Math.min(200, Math.max(1, filters.limit ?? 20));
  const sql = `
    SELECT * FROM activities
    WHERE ${where.join(" AND ")}
    ORDER BY start_time_utc DESC
    LIMIT ?
  `;
  const res = await db
    .prepare(sql)
    .bind(...binds, limit)
    .all<ActivityRow>();

  return (res.results ?? []).map(formatActivitySummary);
}

export function formatActivitySummary(row: ActivityRow) {
  return {
    activity_id: row.activity_id,
    start_time_local: row.start_time_local,
    start_time_utc: row.start_time_utc,
    name: row.activity_name,
    sport_type: row.sport_type,
    parent_sport_type: row.parent_sport_type,
    distance_km: row.distance_m ? Number((row.distance_m / 1000).toFixed(2)) : null,
    duration_min: row.duration_s ? Number((row.duration_s / 60).toFixed(1)) : null,
    pace_or_speed: formatPaceOrSpeed(row.avg_speed_mps, row.parent_sport_type),
    avg_hr: row.avg_hr,
    max_hr: row.max_hr,
    calories: row.calories ? Math.round(row.calories) : null,
    elevation_gain_m: row.elevation_gain_m ? Math.round(row.elevation_gain_m) : null,
    avg_power_w: row.avg_power_w ? Math.round(row.avg_power_w) : null,
    aerobic_te: row.aerobic_te,
    anaerobic_te: row.anaerobic_te,
    training_load: row.training_load ? Number(row.training_load.toFixed(1)) : null,
    rpe: row.rpe,
    feel: row.feel,
  };
}

export async function getActivityDetail(
  db: D1Database,
  userId: string,
  activityId: string,
  options: { include_splits?: boolean; include_hr_zones?: boolean; include_exercise_sets?: boolean },
) {
  const row = await db
    .prepare("SELECT * FROM activities WHERE user_id = ? AND activity_id = ?")
    .bind(userId, activityId)
    .first<ActivityRow>();
  if (!row) {
    return { found: false, activity_id: activityId };
  }

  const splits = safeJsonParse<SplitItem[]>(row.splits_json, []);
  const hrZones = safeJsonParse<ZoneItem[]>(row.hr_zones_json, []);
  const powerZones = safeJsonParse<ZoneItem[]>(row.power_zones_json, []);
  const exerciseSets = safeJsonParse<Record<string, unknown>[]>(row.exercise_sets_json, []);
  const sportMetrics = safeJsonParse<Record<string, unknown>>(row.sport_metrics_json, {});
  const weather = safeJsonParse<Record<string, unknown> | null>(row.weather_json, null);
  const gear = safeJsonParse<Record<string, unknown>[]>(row.gear_json, []);

  return {
    found: true,
    summary: formatActivitySummary(row),
    details: {
      moving_duration_min: row.moving_duration_s
        ? Number((row.moving_duration_s / 60).toFixed(1))
        : null,
      elapsed_duration_min: row.elapsed_duration_s
        ? Number((row.elapsed_duration_s / 60).toFixed(1))
        : null,
      avg_cadence: row.avg_cadence,
      max_cadence: row.max_cadence,
      avg_power_w: row.avg_power_w,
      max_power_w: row.max_power_w,
      normalized_power_w: row.normalized_power_w,
      elevation_loss_m: row.elevation_loss_m,
      vo2max_value: row.vo2max_value,
      location_name: row.location_name,
      weather,
      gear,
      sport_metrics: sportMetrics,
    },
    aerobic_decoupling: computeAerobicDecoupling(splits),
    hr_zone_summary: options.include_hr_zones === false ? undefined : summarizeHrZones(hrZones),
    power_zones: powerZones.length > 0 ? powerZones : undefined,
    splits:
      options.include_splits === false
        ? undefined
        : splits.map((s) => ({
            ...s,
            pace_or_speed: formatPaceOrSpeed(s.avg_speed_mps, row.parent_sport_type),
          })),
    exercise_sets:
      options.include_exercise_sets === false || exerciseSets.length === 0
        ? undefined
        : exerciseSets,
  };
}

export async function getTrainingLoadTrends(
  db: D1Database,
  userId: string,
  days = 28,
  sportType?: string,
) {
  const clampedDays = Math.min(365, Math.max(7, days));
  const cutoffIso = new Date(Date.now() - clampedDays * 86400 * 1000).toISOString();
  const actSql = sportType
    ? `SELECT * FROM activities
       WHERE user_id = ? AND start_time_utc >= ?
         AND (LOWER(sport_type) = LOWER(?) OR LOWER(parent_sport_type) = LOWER(?))
       ORDER BY start_time_utc DESC`
    : "SELECT * FROM activities WHERE user_id = ? AND start_time_utc >= ? ORDER BY start_time_utc DESC";
  const actRes = sportType
    ? await db.prepare(actSql).bind(userId, cutoffIso, sportType, sportType).all<ActivityRow>()
    : await db.prepare(actSql).bind(userId, cutoffIso).all<ActivityRow>();

  const dailyRes = await db
    .prepare("SELECT * FROM daily_metrics WHERE user_id = ? ORDER BY date DESC LIMIT ?")
    .bind(userId, clampedDays)
    .all<DailyMetricRow>();

  return computeTrainingLoadAnalytics(actRes.results ?? [], dailyRes.results ?? [], clampedDays);
}

export async function getSleepAndHrvTrends(db: D1Database, userId: string, days = 14) {
  const clampedDays = Math.min(365, Math.max(3, days));
  const res = await db
    .prepare("SELECT * FROM daily_metrics WHERE user_id = ? ORDER BY date DESC LIMIT ?")
    .bind(userId, clampedDays)
    .all<DailyMetricRow>();
  const rows = res.results ?? [];

  const avg = (nums: Array<number | null>) => {
    const valid = nums.filter((n): n is number => typeof n === "number");
    return valid.length > 0
      ? Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(1))
      : null;
  };

  return {
    window_days: clampedDays,
    days_with_data: rows.length,
    averages: {
      sleep_hours: avg(rows.map((r) => (r.sleep_seconds ? r.sleep_seconds / 3600 : null))),
      sleep_score: avg(rows.map((r) => r.sleep_score)),
      hrv_ms: avg(rows.map((r) => r.hrv_last_night_ms)),
      resting_hr: avg(rows.map((r) => r.resting_hr)),
      stress_avg: avg(rows.map((r) => r.stress_avg)),
      training_readiness: avg(rows.map((r) => r.training_readiness_score)),
    },
    daily_series: rows.map((r) => ({
      date: r.date,
      sleep_hours: r.sleep_seconds ? Number((r.sleep_seconds / 3600).toFixed(2)) : null,
      sleep_score: r.sleep_score,
      hrv_ms: r.hrv_last_night_ms,
      hrv_status: r.hrv_status,
      resting_hr: r.resting_hr,
      body_battery_high: r.body_battery_high,
      stress_avg: r.stress_avg,
      readiness: r.training_readiness_score,
    })),
  };
}

export async function getBodyAndGear(db: D1Database, userId: string, days = 60) {
  const clampedDays = Math.min(365, Math.max(7, days));
  const cutoffDate = new Date(Date.now() - clampedDays * 86400 * 1000).toISOString().slice(0, 10);

  const bodyRes = await db
    .prepare(
      "SELECT * FROM body_measurements WHERE user_id = ? AND date >= ? ORDER BY measured_at_utc DESC LIMIT 60",
    )
    .bind(userId, cutoffDate)
    .all<BodyMeasurementRow>();

  const latestPerf = await db
    .prepare(
      `SELECT date, vo2max_running, vo2max_cycling, endurance_score, hill_score,
              lactate_threshold_hr, lactate_threshold_speed_mps
       FROM daily_metrics
       WHERE user_id = ?
         AND (vo2max_running IS NOT NULL OR vo2max_cycling IS NOT NULL
              OR endurance_score IS NOT NULL OR lactate_threshold_hr IS NOT NULL)
       ORDER BY date DESC LIMIT 1`,
    )
    .bind(userId)
    .first<Partial<DailyMetricRow>>();

  const gearRes = await db
    .prepare("SELECT * FROM gear WHERE user_id = ? ORDER BY status ASC, total_distance_m DESC")
    .bind(userId)
    .all<GearRow>();

  return {
    performance_markers: latestPerf
      ? {
          as_of: latestPerf.date,
          vo2max_running: latestPerf.vo2max_running,
          vo2max_cycling: latestPerf.vo2max_cycling,
          endurance_score: latestPerf.endurance_score,
          hill_score: latestPerf.hill_score,
          lactate_threshold_hr: latestPerf.lactate_threshold_hr,
          lactate_threshold_pace: formatPaceOrSpeed(
            latestPerf.lactate_threshold_speed_mps && latestPerf.lactate_threshold_speed_mps < 1.0
              ? latestPerf.lactate_threshold_speed_mps * 10
              : latestPerf.lactate_threshold_speed_mps,
            "running",
          ),
        }
      : null,
    body_measurements: (bodyRes.results ?? []).map((b) => ({
      date: b.date,
      weight_kg: b.weight_kg,
      bmi: b.bmi,
      body_fat_pct: b.body_fat_pct,
      muscle_mass_kg: b.muscle_mass_kg,
      body_water_pct: b.body_water_pct,
      visceral_fat: b.visceral_fat,
    })),
    gear: (gearRes.results ?? []).map((g) => ({
      gear_uuid: g.gear_uuid,
      display_name: g.display_name,
      brand: g.brand,
      model: g.model,
      gear_type: g.gear_type,
      status: g.status,
      total_km: g.total_distance_m ? Number((g.total_distance_m / 1000).toFixed(1)) : 0,
      max_km: g.max_distance_m ? Number((g.max_distance_m / 1000).toFixed(1)) : null,
      usage_pct:
        g.max_distance_m && g.max_distance_m > 0 && g.total_distance_m
          ? Math.round((g.total_distance_m / g.max_distance_m) * 100)
          : null,
      total_activities: g.total_activities,
    })),
  };
}

export async function getCoachMemory(
  db: D1Database,
  userId: string,
  filters: {
    category?: string;
    status?: string;
    sport_type?: string;
    query?: string;
    limit?: number;
  },
) {
  const where: string[] = ["user_id = ?"];
  const binds: unknown[] = [userId];

  if (filters.category) {
    where.push("category = ?");
    binds.push(filters.category);
  }
  if (filters.status) {
    where.push("status = ?");
    binds.push(filters.status);
  } else {
    where.push("status = 'active'");
  }
  if (filters.sport_type) {
    where.push("(sport_type IS NULL OR LOWER(sport_type) = LOWER(?))");
    binds.push(filters.sport_type);
  }
  if (filters.query) {
    where.push("(title LIKE ? OR content LIKE ? OR tags_json LIKE ?)");
    const q = `%${filters.query}%`;
    binds.push(q, q, q);
  }

  const limit = Math.min(50, Math.max(1, filters.limit ?? 20));
  const res = await db
    .prepare(
      `SELECT * FROM coach_memory
       WHERE ${where.join(" AND ")}
       ORDER BY date DESC, updated_at DESC
       LIMIT ?`,
    )
    .bind(...binds, limit)
    .all<CoachMemoryRow>();

  return (res.results ?? []).map((row) => ({
    id: row.id,
    date: row.date,
    category: row.category,
    sport_type: row.sport_type,
    activity_id: row.activity_id,
    status: row.status,
    title: row.title,
    content: row.content,
    action_items: safeJsonParse<string[]>(row.action_items_json, []),
    tags: safeJsonParse<string[]>(row.tags_json, []),
    created_by: row.created_by,
    updated_at: row.updated_at,
  }));
}

export async function saveCoachNote(
  db: D1Database,
  userId: string,
  input: {
    id?: string;
    date: string;
    category: string;
    sport_type?: string;
    activity_id?: string;
    status?: string;
    title: string;
    content: string;
    action_items?: string[];
    tags?: string[];
    created_by?: string;
  },
) {
  const id = input.id || randomId("note");
  const nowIso = new Date().toISOString();
  const status = input.status || "active";

  // Verify ownership if updating an existing note ID
  if (input.id) {
    const existing = await db
      .prepare("SELECT user_id FROM coach_memory WHERE id = ?")
      .bind(input.id)
      .first<{ user_id: string }>();
    if (existing && existing.user_id !== userId) {
      throw new Error("Cannot modify another user's coach note");
    }
  }

  await db
    .prepare(
      `INSERT INTO coach_memory (
        id, user_id, created_at, updated_at, date, category, sport_type, activity_id,
        status, title, content, action_items_json, tags_json, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        updated_at = excluded.updated_at,
        date = excluded.date,
        category = excluded.category,
        sport_type = excluded.sport_type,
        activity_id = excluded.activity_id,
        status = excluded.status,
        title = excluded.title,
        content = excluded.content,
        action_items_json = excluded.action_items_json,
        tags_json = excluded.tags_json`,
    )
    .bind(
      id,
      userId,
      nowIso,
      nowIso,
      input.date,
      input.category,
      input.sport_type ?? null,
      input.activity_id ?? null,
      status,
      input.title,
      input.content,
      JSON.stringify(input.action_items ?? []),
      JSON.stringify(input.tags ?? []),
      input.created_by ?? "ai-coach",
    )
    .run();

  return { id, status, date: input.date, title: input.title, saved: true };
}

export async function updateCoachNoteStatus(
  db: D1Database,
  userId: string,
  id: string,
  status: "active" | "resolved" | "archived",
) {
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare("UPDATE coach_memory SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?")
    .bind(status, nowIso, id, userId)
    .run();
  return { id, status, updated: (res.meta.changes ?? 0) > 0 };
}

export async function getSyncStatus(db: D1Database, userId: string) {
  const user = await db
    .prepare(
      `SELECT user_id, display_name, timezone, garmin_is_cn, garmin_token_status,
              garmin_last_error, garmin_last_sync_at, updated_at
       FROM users WHERE user_id = ?`,
    )
    .bind(userId)
    .first<Partial<UserRow>>();

  const counts = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM activities WHERE user_id = ?) AS activity_count,
        (SELECT MAX(start_time_utc) FROM activities WHERE user_id = ?) AS latest_activity_utc,
        (SELECT COUNT(*) FROM daily_metrics WHERE user_id = ?) AS daily_count,
        (SELECT MAX(date) FROM daily_metrics WHERE user_id = ?) AS latest_daily_date,
        (SELECT COUNT(*) FROM coach_memory WHERE user_id = ? AND status = 'active') AS active_coach_notes,
        (SELECT COUNT(*) FROM mcp_event_subscriptions WHERE user_id = ? AND status = 'active') AS active_event_subscriptions`,
    )
    .bind(userId, userId, userId, userId, userId, userId)
    .first<Record<string, unknown>>();

  const pendingReq = await db
    .prepare(
      "SELECT id, job_type, requested_at, lookback_days, status FROM sync_requests WHERE user_id = ? ORDER BY requested_at DESC LIMIT 1",
    )
    .bind(userId)
    .first<Record<string, unknown>>();

  return {
    user: {
      user_id: userId,
      display_name: user?.display_name ?? userId,
      region: user?.garmin_is_cn === 0 ? "garmin.com" : "garmin.cn",
    },
    syncer: {
      token_status: user?.garmin_token_status ?? "unlinked",
      last_sync_at: user?.garmin_last_sync_at ?? null,
      last_error: user?.garmin_last_error ?? null,
    },
    database: counts ?? {},
    latest_sync_request: pendingReq ?? null,
  };
}

export interface PortalSnapshot {
  latestDaily: {
    date: string;
    sleep_score: number | null;
    sleep_seconds: number | null;
    body_battery_high: number | null;
    body_battery_low: number | null;
    hrv_last_night_ms: number | null;
    hrv_status: string | null;
    resting_hr: number | null;
    steps: number | null;
    step_goal: number | null;
    stress_avg: number | null;
    training_readiness_score: number | null;
    training_status_phrase: string | null;
  } | null;
  recentActivities: Array<{
    activity_id: string;
    activity_name: string | null;
    sport_type: string;
    start_time_local: string | null;
    start_time_utc: string;
    distance_m: number | null;
    duration_s: number | null;
    avg_hr: number | null;
    calories: number | null;
  }>;
  activeEventNames: string[];
}

export async function getPortalSnapshot(db: D1Database, userId: string): Promise<PortalSnapshot> {
  const nowIso = new Date().toISOString();
  const [latestDaily, recentRes, activeSubsRes] = await Promise.all([
    db
      .prepare(
        `SELECT date, sleep_score, sleep_seconds, body_battery_high, body_battery_low,
                hrv_last_night_ms, hrv_status, resting_hr, steps, step_goal, stress_avg,
                training_readiness_score, training_status_phrase
         FROM daily_metrics
         WHERE user_id = ?
         ORDER BY date DESC
         LIMIT 1`,
      )
      .bind(userId)
      .first<PortalSnapshot["latestDaily"]>(),
    db
      .prepare(
        `SELECT activity_id, activity_name, sport_type, start_time_local, start_time_utc,
                distance_m, duration_s, avg_hr, calories
         FROM activities
         WHERE user_id = ?
         ORDER BY start_time_utc DESC
         LIMIT 4`,
      )
      .bind(userId)
      .all<PortalSnapshot["recentActivities"][number]>(),
    db
      .prepare(
        `SELECT DISTINCT event_name
         FROM mcp_event_subscriptions
         WHERE user_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .bind(userId, nowIso)
      .all<{ event_name: string }>(),
  ]);

  return {
    latestDaily: latestDaily ?? null,
    recentActivities: recentRes.results ?? [],
    activeEventNames: (activeSubsRes.results ?? []).map((row) => row.event_name),
  };
}
