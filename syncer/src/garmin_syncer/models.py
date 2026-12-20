"""Pydantic payload models shared between Garmin CN Syncer and CF Worker."""

from __future__ import annotations

from typing import Any
from pydantic import BaseModel, Field


class ActivityRecord(BaseModel):
    activity_id: str
    start_time_utc: str
    start_time_local: str | None = None
    activity_name: str | None = None
    sport_type: str
    parent_sport_type: str | None = None
    distance_m: float | None = None
    duration_s: float | None = None
    moving_duration_s: float | None = None
    elapsed_duration_s: float | None = None
    avg_speed_mps: float | None = None
    max_speed_mps: float | None = None
    avg_hr: float | None = None
    max_hr: float | None = None
    calories: float | None = None
    elevation_gain_m: float | None = None
    elevation_loss_m: float | None = None
    avg_cadence: float | None = None
    max_cadence: float | None = None
    avg_power_w: float | None = None
    max_power_w: float | None = None
    normalized_power_w: float | None = None
    aerobic_te: float | None = None
    anaerobic_te: float | None = None
    training_load: float | None = None
    vo2max_value: float | None = None
    rpe: float | None = None
    feel: str | None = None
    location_name: str | None = None
    device_name: str | None = None
    sport_metrics: dict[str, Any] = Field(default_factory=dict)
    splits: list[dict[str, Any]] = Field(default_factory=list)
    hr_zones: list[dict[str, Any]] = Field(default_factory=list)
    power_zones: list[dict[str, Any]] = Field(default_factory=list)
    exercise_sets: list[dict[str, Any]] = Field(default_factory=list)
    weather: dict[str, Any] | None = None
    gear: list[dict[str, Any]] = Field(default_factory=list)
    raw_summary: dict[str, Any] = Field(default_factory=dict)


class DailyMetricRecord(BaseModel):
    date: str
    sleep_score: int | None = None
    sleep_seconds: int | None = None
    deep_sleep_s: int | None = None
    light_sleep_s: int | None = None
    rem_sleep_s: int | None = None
    awake_s: int | None = None
    sleep_start_utc: str | None = None
    sleep_end_utc: str | None = None
    avg_spo2: float | None = None
    avg_respiration: float | None = None
    hrv_last_night_ms: float | None = None
    hrv_weekly_avg_ms: float | None = None
    hrv_baseline_low_ms: float | None = None
    hrv_baseline_high_ms: float | None = None
    hrv_status: str | None = None
    resting_hr: int | None = None
    min_hr: int | None = None
    max_hr: int | None = None
    body_battery_high: int | None = None
    body_battery_low: int | None = None
    body_battery_charged: int | None = None
    body_battery_drained: int | None = None
    stress_avg: int | None = None
    stress_max: int | None = None
    training_readiness_score: int | None = None
    training_readiness_level: str | None = None
    training_status_phrase: str | None = None
    acute_load: float | None = None
    chronic_load: float | None = None
    acwr_ratio: float | None = None
    steps: int | None = None
    step_goal: int | None = None
    floors_climbed: float | None = None
    intensity_moderate_min: int | None = None
    intensity_vigorous_min: int | None = None
    active_calories: float | None = None
    total_calories: float | None = None
    vo2max_running: float | None = None
    vo2max_cycling: float | None = None
    endurance_score: float | None = None
    hill_score: float | None = None
    lactate_threshold_hr: int | None = None
    lactate_threshold_speed_mps: float | None = None
    raw: dict[str, Any] = Field(default_factory=dict)


class BodyMeasurementRecord(BaseModel):
    measured_at_utc: str
    date: str
    weight_kg: float | None = None
    bmi: float | None = None
    body_fat_pct: float | None = None
    muscle_mass_kg: float | None = None
    bone_mass_kg: float | None = None
    body_water_pct: float | None = None
    visceral_fat: float | None = None
    metabolic_age: int | None = None
    source_type: str | None = None


class GearRecord(BaseModel):
    gear_uuid: str
    display_name: str
    brand: str | None = None
    model: str | None = None
    gear_type: str | None = None
    status: str | None = None
    date_begin: str | None = None
    date_end: str | None = None
    max_distance_m: float | None = None
    total_distance_m: float | None = None
    total_activities: int | None = None


class IngestBatch(BaseModel):
    user_id: str = "owner"
    syncer_version: str = "0.2.0"
    synced_at: str
    token_status: str = "ok"
    is_backfill: bool = False
    sync_request_id: str | None = None
    refreshed_tokens_json: str | None = None
    token_version: str | None = None
    activities: list[ActivityRecord] = Field(default_factory=list)
    daily_metrics: list[DailyMetricRecord] = Field(default_factory=list)
    body_measurements: list[BodyMeasurementRecord] = Field(default_factory=list)
    gear: list[GearRecord] = Field(default_factory=list)
