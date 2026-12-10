"""Unit tests for Garmin CN multi-sport extractors and Worker HMAC signing."""

from __future__ import annotations

from garmin_syncer.extractors import (
    extract_activity,
    extract_body_measurements,
    extract_daily_metrics,
    extract_gear_records,
)
from garmin_syncer.worker_client import sign_ingest_request


def test_extract_running_activity_with_splits_and_zones() -> None:
    summary = {
        "activityId": 123456789,
        "activityName": "Morning Tempo Run",
        "startTimeGMT": "2026-12-10 00:30:00",
        "startTimeLocal": "2026-12-10 08:30:00",
        "activityType": {"typeKey": "running", "parentTypeId": 1},
        "distance": 10000.0,
        "duration": 2850.0,
        "averageSpeed": 3.508,
        "averageHR": 158.0,
        "maxHR": 176.0,
        "calories": 680.0,
        "elevationGain": 55.0,
        "averageRunningCadenceInStepsPerMinute": 178.0,
        "aerobicTrainingEffect": 3.8,
        "anaerobicTrainingEffect": 1.2,
        "activityTrainingLoad": 142.5,
        "workoutRpe": 70,
    }
    splits = {
        "lapDTOs": [
            {"lapIndex": 1, "distance": 1000, "duration": 290, "averageSpeed": 3.45, "averageHR": 150},
            {"lapIndex": 2, "distance": 1000, "duration": 280, "averageSpeed": 3.57, "averageHR": 162},
        ]
    }
    hr_zones = [
        {"zoneNumber": 2, "zoneLowBoundary": 125, "secsInZone": 600},
        {"zoneNumber": 4, "zoneLowBoundary": 158, "secsInZone": 1800},
    ]

    act = extract_activity(summary, splits=splits, hr_zones=hr_zones)
    assert act.activity_id == "123456789"
    assert act.start_time_utc == "2026-12-10T00:30:00Z"
    assert act.sport_type == "running"
    assert act.parent_sport_type == "running"
    assert act.rpe == 7.0
    assert len(act.splits) == 2
    assert len(act.hr_zones) == 2


def test_extract_strength_activity_with_exercise_sets() -> None:
    summary = {
        "activityId": 987654321,
        "activityName": "Upper Body Strength",
        "startTimeGMT": "2026-12-09 11:00:00",
        "activityType": {"typeKey": "strength_training", "parentTypeId": 29},
        "duration": 3600.0,
        "averageHR": 118.0,
        "totalSets": 16,
        "totalReps": 140,
    }
    sets_raw = {
        "exerciseSets": [
            {
                "setType": "ACTIVE",
                "repetitionCount": 10,
                "weight": 60000,
                "duration": 42.0,
                "exercises": [{"category": "BENCH_PRESS", "name": "BARBELL_BENCH_PRESS"}],
            }
        ]
    }
    act = extract_activity(summary, exercise_sets=sets_raw)
    assert act.parent_sport_type == "fitness_equipment"
    assert act.sport_metrics["totalSets"] == 16
    assert len(act.exercise_sets) == 1
    assert act.exercise_sets[0]["weight_kg"] == 60.0
    assert act.exercise_sets[0]["exercises"] == ["BARBELL_BENCH_PRESS"]


def test_extract_daily_metrics_body_and_gear() -> None:
    dm = extract_daily_metrics(
        "2026-12-10",
        user_summary={
            "restingHeartRate": 48,
            "totalSteps": 9200,
            "bodyBatteryHighestValue": 92,
            "bodyBatteryLowestValue": 38,
            "averageStressLevel": 24,
        },
        sleep_data={
            "dailySleepDTO": {
                "sleepTimeSeconds": 27600,
                "deepSleepSeconds": 5400,
                "remSleepSeconds": 6200,
                "sleepScores": {"overall": {"value": 86}},
            }
        },
        hrv_data={
            "hrvSummary": {
                "lastNightAvg": 68,
                "weeklyAvg": 65,
                "status": "BALANCED",
                "baseline": {"balancedLow": 55, "balancedUpper": 78},
            }
        },
        training_readiness=[{"score": 82, "level": "HIGH"}],
        training_status={
            "mostRecentTrainingStatus": {
                "latestTrainingStatusData": {
                    "123": {
                        "trainingStatusFeedbackPhrase": "PRODUCTIVE_1",
                        "acuteTrainingLoadDTO": {
                            "dailyTrainingLoadAcute": 520,
                            "dailyTrainingLoadChronic": 460,
                            "dailyAcuteChronicWorkloadRatio": 1.13,
                        },
                    }
                }
            }
        },
    )
    assert dm.sleep_score == 86
    assert dm.hrv_last_night_ms == 68
    assert dm.acwr_ratio == 1.13
    assert dm.training_readiness_score == 82

    body = extract_body_measurements(
        {
            "dateWeightList": [
                {
                    "calendarDate": "2026-12-10",
                    "timestampGMT": 1796860800000,
                    "weight": 68500,
                    "bmi": 21.8,
                    "bodyFat": 14.2,
                }
            ]
        }
    )
    assert len(body) == 1
    assert body[0].weight_kg == 68.5

    gear = extract_gear_records(
        [
            {
                "uuid": "shoe-1",
                "displayName": "Asics Superblast 2",
                "gearTypeName": "Shoes",
                "gearStatusName": "active",
                "maximumMeters": 600000,
            }
        ],
        {"shoe-1": {"totalDistance": 420000, "totalActivities": 38}},
    )
    assert len(gear) == 1
    assert gear[0].total_distance_m == 420000


def test_sign_ingest_request_deterministic() -> None:
    sig1 = sign_ingest_request("my-secret", "1796860800", "POST", "/internal/ingest", b'{"ok":true}')
    sig2 = sign_ingest_request("my-secret", "1796860800", "POST", "/internal/ingest", b'{"ok":true}')
    sig3 = sign_ingest_request("wrong", "1796860800", "POST", "/internal/ingest", b'{"ok":true}')
    assert sig1 == sig2
    assert sig1 != sig3
    assert len(sig1) == 64


def test_missing_token_raises_auth_required_through_safe_call(tmp_path) -> None:
    import pytest
    from garmin_syncer.garmin_client import GarminAuthRequiredError, GarminCNClient

    client = GarminCNClient(tokenstore=tmp_path / "missing_tokens", is_cn=True)
    with pytest.raises(GarminAuthRequiredError):
        client.fetch_recent_activity_summaries(limit=5)


def test_auth_server_signature_and_mfa_store() -> None:
    import time
    from garmin_syncer.auth_server import MfaSessionStore, verify_signed_request

    secret = "test-secret-123"
    ts = str(int(time.time()))
    body = b'{"email":"a@b.com"}'
    sig = f"v1={sign_ingest_request(secret, ts, 'POST', '/auth/start', body)}"
    assert verify_signed_request(secret, "POST", "/auth/start", body, ts, sig) is True
    assert verify_signed_request("wrong", "POST", "/auth/start", body, ts, sig) is False

    store = MfaSessionStore()
    sid = store.put({"state": "abc"}, True)
    popped = store.pop(sid)
    assert popped == ({"state": "abc"}, True)
    # Single-use pop
    assert store.pop(sid) is None
