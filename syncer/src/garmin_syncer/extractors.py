"""Normalization helpers converting raw Garmin Connect CN payloads into clean multi-sport models."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from .models import (
    ActivityRecord,
    BodyMeasurementRecord,
    DailyMetricRecord,
    GearRecord,
)


def _float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _int(val: Any) -> int | None:
    f = _float(val)
    return int(round(f)) if f is not None else None


def _str(val: Any) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    return s or None


def _epoch_ms_to_iso(val: Any) -> str | None:
    f = _float(val)
    if f is None or f <= 0:
        return None
    # Garmin sometimes returns milliseconds, sometimes seconds
    ts = f / 1000.0 if f > 1e11 else f
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def _normalize_garmin_utc(val: Any) -> str:
    """Convert Garmin 'YYYY-MM-DD HH:MM:SS' or ISO string into strict UTC ISO-8601."""
    if not val:
        return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    s = str(val).strip()
    if "T" not in s and " " in s:
        s = s.replace(" ", "T", 1)
    if not (s.endswith("Z") or "+" in s[10:] or "-" in s[10:]):
        s = f"{s}Z"
    return s


def _resolve_parent_sport(sport_type: str, parent_type_id: Any) -> str:
    s = sport_type.lower()
    if "run" in s or "jog" in s or "treadmill" in s or "track" in s:
        return "running"
    if "cycl" in s or "bik" in s or "spin" in s or "gravel" in s or "mtb" in s:
        return "cycling"
    if "swim" in s:
        return "swimming"
    if "strength" in s or "hiit" in s or "cardio" in s or "fitness" in s or "pilates" in s or "yoga" in s:
        return "fitness_equipment"
    if "walk" in s or "hik" in s or "climb" in s or "mountaineer" in s:
        return "hiking_walking"
    if any(k in s for k in ("badminton", "tennis", "squash", "pickleball", "table_tennis", "racket")):
        return "racket_sports"
    if any(k in s for k in ("basketball", "football", "soccer", "volleyball", "baseball", "hockey")):
        return "team_sports"
    if any(k in s for k in ("ski", "snowboard", "skate")):
        return "winter_sports"
    if any(k in s for k in ("row", "kayak", "paddle", "surf", "sail")):
        return "water_sports"
    if parent_type_id == 1:
        return "running"
    if parent_type_id == 2:
        return "cycling"
    if parent_type_id == 26:
        return "swimming"
    if parent_type_id == 29:
        return "fitness_equipment"
    return "other"


def _extract_sport_metrics(summary: dict[str, Any], detail: dict[str, Any] | None) -> dict[str, Any]:
    """Capture sport-specific metrics (running dynamics, swimming, cycling, strength, etc.)."""
    detail_summary = (detail or {}).get("summaryDTO") or {}
    merged = {**summary, **detail_summary}

    candidate_keys = [
        # Running dynamics
        "avgStrideLength",
        "avgGroundContactTime",
        "avgGroundContactBalance",
        "avgVerticalOscillation",
        "avgVerticalRatio",
        "avgRunningCadenceInStepsPerMinute",
        "maxRunningCadenceInStepsPerMinute",
        "avgGradeAdjustedSpeed",
        # Swimming
        "poolLength",
        "unitOfPoolLength",
        "averageSwolf",
        "activeLengths",
        "avgStrokes",
        "totalNumberOfStrokes",
        "avgStrokeDistance",
        # Cycling / Power
        "trainingStressScore",
        "intensityFactor",
        "avgLeftBalance",
        "avgRightBalance",
        "leftBalance",
        "rightBalance",
        "avgBikeCadence",
        "maxBikeCadence",
        "max20MinPower",
        "avgPower",
        # Strength / HIIT
        "totalSets",
        "activeSets",
        "totalReps",
        # General / Physiological
        "avgRespirationRate",
        "maxRespirationRate",
        "minTemperature",
        "maxTemperature",
        "waterEstimated",
        "moderateIntensityMinutes",
        "vigorousIntensityMinutes",
        "differenceBodyBattery",
        "steps",
        "lapCount",
        "pr",
        "trainingEffectLabel",
        "activityTrainingLoad",
    ]
    out: dict[str, Any] = {}
    for key in candidate_keys:
        val = merged.get(key)
        if val is not None:
            out[key] = val
    return out


def _normalize_splits(splits_raw: Any) -> list[dict[str, Any]]:
    if not isinstance(splits_raw, dict):
        return []
    laps = splits_raw.get("lapDTOs") or splits_raw.get("splitSummaries") or []
    if not isinstance(laps, list):
        return []
    normalized: list[dict[str, Any]] = []
    for idx, lap in enumerate(laps[:120], start=1):
        if not isinstance(lap, dict):
            continue
        item = {
            "index": lap.get("lapIndex") or idx,
            "distance_m": _float(lap.get("distance")),
            "duration_s": _float(lap.get("duration")),
            "moving_duration_s": _float(lap.get("movingDuration")),
            "avg_speed_mps": _float(lap.get("averageSpeed")),
            "avg_hr": _float(lap.get("averageHR")),
            "max_hr": _float(lap.get("maxHR")),
            "avg_cadence": _float(
                lap.get("averageRunCadence")
                or lap.get("averageBikeCadence")
                or lap.get("averageSwimCadence")
            ),
            "avg_power_w": _float(lap.get("averagePower")),
            "elevation_gain_m": _float(lap.get("elevationGain")),
            "elevation_loss_m": _float(lap.get("elevationLoss")),
            "calories": _float(lap.get("calories")),
            "intensity_type": _str(lap.get("intensityType")),
        }
        normalized.append({k: v for k, v in item.items() if v is not None})
    return normalized


def _normalize_zones(zones_raw: Any) -> list[dict[str, Any]]:
    items = zones_raw if isinstance(zones_raw, list) else []
    out: list[dict[str, Any]] = []
    for z in items:
        if not isinstance(z, dict):
            continue
        out.append(
            {
                "zone": _int(z.get("zoneNumber")),
                "low_boundary": _float(z.get("zoneLowBoundary")),
                "secs_in_zone": _float(z.get("secsInZone")),
            }
        )
    return out


def _normalize_exercise_sets(sets_raw: Any) -> list[dict[str, Any]]:
    if not isinstance(sets_raw, dict):
        return []
    raw_sets = sets_raw.get("exerciseSets") or []
    if not isinstance(raw_sets, list):
        return []
    out: list[dict[str, Any]] = []
    for idx, s in enumerate(raw_sets[:200], start=1):
        if not isinstance(s, dict):
            continue
        exercises = s.get("exercises") or []
        names = [
            e.get("name") or e.get("category")
            for e in exercises
            if isinstance(e, dict) and (e.get("name") or e.get("category"))
        ]
        weight_g = _float(s.get("weight"))
        out.append(
            {
                "set_index": idx,
                "set_type": _str(s.get("setType")),
                "exercises": names,
                "reps": _int(s.get("repetitionCount")),
                "weight_kg": round(weight_g / 1000.0, 2) if weight_g and weight_g > 0 else None,
                "duration_s": _float(s.get("duration")),
            }
        )
    return out


def _normalize_weather(weather_raw: Any) -> dict[str, Any] | None:
    if not isinstance(weather_raw, dict) or not weather_raw:
        return None
    temp_f = _float(weather_raw.get("temp"))
    # Garmin weather temp is often in Fahrenheit unless apparentTemp/unit says C
    temp_c = round((temp_f - 32.0) * 5.0 / 9.0, 1) if temp_f is not None else None
    out = {
        "temp_c": temp_c,
        "temp_raw": temp_f,
        "relative_humidity": _int(weather_raw.get("relativeHumidity")),
        "wind_speed": _float(weather_raw.get("windSpeed")),
        "weather_desc": _str(
            (weather_raw.get("weatherTypeDTO") or {}).get("desc")
            if isinstance(weather_raw.get("weatherTypeDTO"), dict)
            else None
        ),
    }
    cleaned = {k: v for k, v in out.items() if v is not None}
    return cleaned or None


def _normalize_activity_gear(gear_raw: Any) -> list[dict[str, Any]]:
    items = gear_raw if isinstance(gear_raw, list) else []
    out: list[dict[str, Any]] = []
    for g in items:
        if not isinstance(g, dict):
            continue
        out.append(
            {
                "uuid": _str(g.get("uuid")),
                "display_name": _str(g.get("displayName") or g.get("customMakeModel")),
                "gear_type": _str(g.get("gearTypeName")),
            }
        )
    return [g for g in out if g.get("uuid") or g.get("display_name")]


def extract_activity(
    summary: dict[str, Any],
    *,
    detail: dict[str, Any] | None = None,
    splits: Any = None,
    hr_zones: Any = None,
    power_zones: Any = None,
    exercise_sets: Any = None,
    weather: Any = None,
    gear: Any = None,
) -> ActivityRecord:
    detail_summary = (detail or {}).get("summaryDTO") or {}
    metadata = (detail or {}).get("metadataDTO") or {}
    activity_type = summary.get("activityType") or (detail or {}).get("activityTypeDTO") or {}
    sport_type = _str(activity_type.get("typeKey")) or "unknown"
    parent_sport_type = _resolve_parent_sport(sport_type, activity_type.get("parentTypeId"))

    # Cadence across sports: running uses steps/min, cycling rpm, swimming strokes/min
    avg_cadence = _float(
        summary.get("averageRunningCadenceInStepsPerMinute")
        or summary.get("averageBikingCadenceInRevPerMinute")
        or summary.get("averageSwimCadenceInStrokesPerMinute")
        or detail_summary.get("averageRunCadence")
        or detail_summary.get("averageBikeCadence")
        or detail_summary.get("averageSwimCadence")
    )
    max_cadence = _float(
        summary.get("maxRunningCadenceInStepsPerMinute")
        or summary.get("maxBikingCadenceInRevPerMinute")
        or detail_summary.get("maxRunCadence")
        or detail_summary.get("maxBikeCadence")
    )

    rpe_raw = _float(
        summary.get("workoutRpe")
        or detail_summary.get("directWorkoutRpe")
        or detail_summary.get("workoutRpe")
    )
    # Garmin stores RPE on 10..100 scale in some responses (e.g. 70 = 7/10)
    rpe = round(rpe_raw / 10.0, 1) if rpe_raw is not None and rpe_raw > 10 else rpe_raw

    feel_raw = summary.get("workoutFeel") or detail_summary.get("directWorkoutFeel")
    feel = _str(feel_raw)

    compact_raw = {
        k: summary[k]
        for k in (
            "activityId",
            "activityName",
            "description",
            "eventType",
            "privacy",
            "hasPolyline",
            "manualActivity",
            "favorite",
            "workoutId",
        )
        if k in summary and summary[k] is not None
    }

    return ActivityRecord(
        activity_id=str(summary.get("activityId") or (detail or {}).get("activityId")),
        start_time_utc=_normalize_garmin_utc(
            summary.get("startTimeGMT") or detail_summary.get("startTimeGMT")
        ),
        start_time_local=_str(
            summary.get("startTimeLocal") or detail_summary.get("startTimeLocal")
        ),
        activity_name=_str(summary.get("activityName") or (detail or {}).get("activityName")),
        sport_type=sport_type,
        parent_sport_type=parent_sport_type,
        distance_m=_float(summary.get("distance") or detail_summary.get("distance")),
        duration_s=_float(summary.get("duration") or detail_summary.get("duration")),
        moving_duration_s=_float(
            summary.get("movingDuration") or detail_summary.get("movingDuration")
        ),
        elapsed_duration_s=_float(
            summary.get("elapsedDuration") or detail_summary.get("elapsedDuration")
        ),
        avg_speed_mps=_float(summary.get("averageSpeed") or detail_summary.get("averageSpeed")),
        max_speed_mps=_float(summary.get("maxSpeed") or detail_summary.get("maxSpeed")),
        avg_hr=_float(summary.get("averageHR") or detail_summary.get("averageHR")),
        max_hr=_float(summary.get("maxHR") or detail_summary.get("maxHR")),
        calories=_float(summary.get("calories") or detail_summary.get("calories")),
        elevation_gain_m=_float(
            summary.get("elevationGain") or detail_summary.get("elevationGain")
        ),
        elevation_loss_m=_float(
            summary.get("elevationLoss") or detail_summary.get("elevationLoss")
        ),
        avg_cadence=avg_cadence,
        max_cadence=max_cadence,
        avg_power_w=_float(summary.get("avgPower") or detail_summary.get("averagePower")),
        max_power_w=_float(summary.get("maxPower") or detail_summary.get("maxPower")),
        normalized_power_w=_float(
            summary.get("normPower") or detail_summary.get("normalizedPower")
        ),
        aerobic_te=_float(
            summary.get("aerobicTrainingEffect") or detail_summary.get("trainingEffect")
        ),
        anaerobic_te=_float(
            summary.get("anaerobicTrainingEffect")
            or detail_summary.get("anaerobicTrainingEffect")
        ),
        training_load=_float(
            summary.get("activityTrainingLoad") or detail_summary.get("activityTrainingLoad")
        ),
        vo2max_value=_float(summary.get("vO2MaxValue")),
        rpe=rpe,
        feel=feel,
        location_name=_str(summary.get("locationName") or (detail or {}).get("locationName")),
        device_name=_str(metadata.get("deviceApplicationInstallationId") or summary.get("deviceId")),
        sport_metrics=_extract_sport_metrics(summary, detail),
        splits=_normalize_splits(splits),
        hr_zones=_normalize_zones(hr_zones),
        power_zones=_normalize_zones(power_zones),
        exercise_sets=_normalize_exercise_sets(exercise_sets),
        weather=_normalize_weather(weather),
        gear=_normalize_activity_gear(gear),
        raw_summary=compact_raw,
    )


def extract_daily_metrics(
    cdate: str,
    *,
    user_summary: dict[str, Any] | None = None,
    sleep_data: dict[str, Any] | None = None,
    hrv_data: dict[str, Any] | None = None,
    training_readiness: list[dict[str, Any]] | dict[str, Any] | None = None,
    training_status: dict[str, Any] | None = None,
    body_battery: list[dict[str, Any]] | None = None,
    stress_data: dict[str, Any] | None = None,
    max_metrics: Any = None,
    endurance_score: dict[str, Any] | None = None,
    hill_score: dict[str, Any] | None = None,
    lactate_threshold: dict[str, Any] | None = None,
) -> DailyMetricRecord:
    us = user_summary or {}
    sleep_dto = (sleep_data or {}).get("dailySleepDTO") or {}
    sleep_scores = sleep_dto.get("sleepScores") or {}
    overall_sleep_score = (
        (sleep_scores.get("overall") or {}).get("value")
        if isinstance(sleep_scores.get("overall"), dict)
        else sleep_dto.get("sleepScore")
    )

    hrv_summary = (hrv_data or {}).get("hrvSummary") or {}
    hrv_baseline = hrv_summary.get("baseline") or {}

    # Training readiness: Garmin returns a list of snapshots; pick the latest or wake-up entry
    tr_entry: dict[str, Any] = {}
    if isinstance(training_readiness, list) and training_readiness:
        tr_entry = training_readiness[0] if isinstance(training_readiness[0], dict) else {}
    elif isinstance(training_readiness, dict):
        tr_entry = training_readiness

    # Training status + acute/chronic load
    ts = training_status or {}
    latest_ts_map = (ts.get("mostRecentTrainingStatus") or {}).get("latestTrainingStatusData") or {}
    latest_ts: dict[str, Any] = {}
    if isinstance(latest_ts_map, dict) and latest_ts_map:
        first_val = next(iter(latest_ts_map.values()))
        if isinstance(first_val, dict):
            latest_ts = first_val
    acwr_dto = latest_ts.get("acuteTrainingLoadDTO") or {}

    # Body battery
    bb_entry: dict[str, Any] = {}
    if isinstance(body_battery, list) and body_battery:
        bb_entry = body_battery[0] if isinstance(body_battery[0], dict) else {}
    bb_values = [
        v[1]
        for v in (bb_entry.get("bodyBatteryValuesArray") or [])
        if isinstance(v, (list, tuple)) and len(v) >= 2 and v[1] is not None
    ]
    bb_high = _int(us.get("bodyBatteryHighestValue") or (max(bb_values) if bb_values else None))
    bb_low = _int(us.get("bodyBatteryLowestValue") or (min(bb_values) if bb_values else None))

    # VO2max from max_metrics or training_status
    vo2_run: float | None = None
    vo2_cyc: float | None = None
    mm_list = max_metrics if isinstance(max_metrics, list) else ([max_metrics] if isinstance(max_metrics, dict) else [])
    for mm in mm_list:
        if not isinstance(mm, dict):
            continue
        generic = mm.get("generic") or {}
        cycling = mm.get("cycling") or {}
        if generic.get("vo2MaxPreciseValue") or generic.get("vo2MaxValue"):
            vo2_run = _float(generic.get("vo2MaxPreciseValue") or generic.get("vo2MaxValue"))
        if cycling.get("vo2MaxPreciseValue") or cycling.get("vo2MaxValue"):
            vo2_cyc = _float(cycling.get("vo2MaxPreciseValue") or cycling.get("vo2MaxValue"))
    if vo2_run is None:
        mrv = ts.get("mostRecentVO2Max") or {}
        if isinstance(mrv, dict):
            generic = mrv.get("generic") or {}
            vo2_run = _float(generic.get("vo2MaxPreciseValue") or generic.get("vo2MaxValue"))

    # Endurance & Hill scores
    es = endurance_score or {}
    hs = hill_score or {}

    # Lactate threshold
    lt = lactate_threshold or {}
    lt_sr = lt.get("speed_and_heart_rate") or lt

    raw_extra: dict[str, Any] = {}
    if tr_entry.get("feedbackShort"):
        raw_extra["readiness_feedback"] = tr_entry.get("feedbackShort")
    if latest_ts.get("trainingStatusFeedbackPhrase"):
        raw_extra["training_status_feedback"] = latest_ts.get("trainingStatusFeedbackPhrase")

    return DailyMetricRecord(
        date=cdate,
        sleep_score=_int(overall_sleep_score),
        sleep_seconds=_int(sleep_dto.get("sleepTimeSeconds") or us.get("sleepingSeconds")),
        deep_sleep_s=_int(sleep_dto.get("deepSleepSeconds")),
        light_sleep_s=_int(sleep_dto.get("lightSleepSeconds")),
        rem_sleep_s=_int(sleep_dto.get("remSleepSeconds")),
        awake_s=_int(sleep_dto.get("awakeSleepSeconds")),
        sleep_start_utc=_epoch_ms_to_iso(sleep_dto.get("sleepStartTimestampGMT")),
        sleep_end_utc=_epoch_ms_to_iso(sleep_dto.get("sleepEndTimestampGMT")),
        avg_spo2=_float(sleep_dto.get("averageSpO2Value") or us.get("averageSpo2")),
        avg_respiration=_float(sleep_dto.get("averageRespirationValue")),
        hrv_last_night_ms=_float(hrv_summary.get("lastNightAvg")),
        hrv_weekly_avg_ms=_float(hrv_summary.get("weeklyAvg")),
        hrv_baseline_low_ms=_float(hrv_baseline.get("balancedLow")),
        hrv_baseline_high_ms=_float(hrv_baseline.get("balancedUpper")),
        hrv_status=_str(hrv_summary.get("status")),
        resting_hr=_int(us.get("restingHeartRate")),
        min_hr=_int(us.get("minHeartRate")),
        max_hr=_int(us.get("maxHeartRate")),
        body_battery_high=bb_high,
        body_battery_low=bb_low,
        body_battery_charged=_int(us.get("bodyBatteryChargedValue") or bb_entry.get("charged")),
        body_battery_drained=_int(us.get("bodyBatteryDrainedValue") or bb_entry.get("drained")),
        stress_avg=_int(us.get("averageStressLevel") or (stress_data or {}).get("avgStressLevel")),
        stress_max=_int(us.get("maxStressLevel") or (stress_data or {}).get("maxStressLevel")),
        training_readiness_score=_int(tr_entry.get("score")),
        training_readiness_level=_str(tr_entry.get("level")),
        training_status_phrase=_str(
            latest_ts.get("trainingStatusFeedbackPhrase") or latest_ts.get("trainingStatus")
        ),
        acute_load=_float(acwr_dto.get("dailyTrainingLoadAcute")),
        chronic_load=_float(acwr_dto.get("dailyTrainingLoadChronic")),
        acwr_ratio=_float(acwr_dto.get("dailyAcuteChronicWorkloadRatio")),
        steps=_int(us.get("totalSteps")),
        step_goal=_int(us.get("dailyStepGoal")),
        floors_climbed=_float(us.get("floorsAscended")),
        intensity_moderate_min=_int(us.get("moderateIntensityMinutes")),
        intensity_vigorous_min=_int(us.get("vigorousIntensityMinutes")),
        active_calories=_float(us.get("activeKilocalories")),
        total_calories=_float(us.get("totalKilocalories")),
        vo2max_running=vo2_run,
        vo2max_cycling=vo2_cyc,
        endurance_score=_float(es.get("overallScore") or es.get("enduranceScore")),
        hill_score=_float(hs.get("overallScore") or hs.get("hillScore")),
        lactate_threshold_hr=_int(lt_sr.get("heartRate") or lt_sr.get("lactateThresholdHeartRate")),
        lactate_threshold_speed_mps=_float(lt_sr.get("speed")),
        raw=raw_extra,
    )


def extract_body_measurements(body_comp: dict[str, Any] | None) -> list[BodyMeasurementRecord]:
    if not isinstance(body_comp, dict):
        return []
    entries = body_comp.get("dateWeightList") or []
    if not isinstance(entries, list):
        return []
    records: list[BodyMeasurementRecord] = []
    for item in entries:
        if not isinstance(item, dict):
            continue
        ts_iso = _epoch_ms_to_iso(item.get("timestampGMT") or item.get("date"))
        cal_date = _str(item.get("calendarDate"))
        if not ts_iso and cal_date:
            ts_iso = f"{cal_date}T00:00:00Z"
        if not ts_iso:
            continue
        weight_g = _float(item.get("weight"))
        muscle_g = _float(item.get("muscleMass"))
        bone_g = _float(item.get("boneMass"))
        records.append(
            BodyMeasurementRecord(
                measured_at_utc=ts_iso,
                date=cal_date or ts_iso[:10],
                weight_kg=round(weight_g / 1000.0, 2) if weight_g and weight_g > 500 else weight_g,
                bmi=_float(item.get("bmi")),
                body_fat_pct=_float(item.get("bodyFat")),
                muscle_mass_kg=(
                    round(muscle_g / 1000.0, 2) if muscle_g and muscle_g > 500 else muscle_g
                ),
                bone_mass_kg=round(bone_g / 1000.0, 2) if bone_g and bone_g > 500 else bone_g,
                body_water_pct=_float(item.get("bodyWater")),
                visceral_fat=_float(item.get("visceralFat")),
                metabolic_age=_int(item.get("metabolicAge")),
                source_type=_str(item.get("sourceType")),
            )
        )
    return records


def extract_gear_records(
    gear_list: Any,
    stats_by_uuid: dict[str, dict[str, Any]] | None = None,
) -> list[GearRecord]:
    items = gear_list if isinstance(gear_list, list) else []
    stats_map = stats_by_uuid or {}
    out: list[GearRecord] = []
    for g in items:
        if not isinstance(g, dict):
            continue
        uuid = _str(g.get("uuid"))
        if not uuid:
            continue
        st = stats_map.get(uuid) or {}
        out.append(
            GearRecord(
                gear_uuid=uuid,
                display_name=_str(g.get("displayName") or g.get("customMakeModel")) or uuid,
                brand=_str(g.get("gearMakeName")),
                model=_str(g.get("gearModelName") or g.get("customMakeModel")),
                gear_type=_str(g.get("gearTypeName")),
                status=_str(g.get("gearStatusName")),
                date_begin=_str(g.get("dateBegin")),
                date_end=_str(g.get("dateEnd")),
                max_distance_m=_float(g.get("maximumMeters")),
                total_distance_m=_float(st.get("totalDistance")),
                total_activities=_int(st.get("totalActivities")),
            )
        )
    return out
