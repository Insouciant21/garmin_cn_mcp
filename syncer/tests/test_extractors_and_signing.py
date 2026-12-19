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
    relay_body = b'{"url":"https://callback.example/hook","headers":{},"body":"{}"}'
    relay_sig = f"v1={sign_ingest_request(secret, ts, 'POST', '/auth/webhook', relay_body)}"
    assert verify_signed_request(secret, "POST", "/auth/webhook", relay_body, ts, relay_sig) is True
    assert verify_signed_request(secret, "POST", "/auth/start", relay_body, ts, relay_sig) is False

    store = MfaSessionStore()
    sid = store.put({"state": "abc"}, True)
    popped = store.pop(sid)
    assert popped == ({"state": "abc"}, True)
    # Single-use pop
    assert store.pop(sid) is None


def test_webhook_relay_rejects_dns_results_that_are_not_public(monkeypatch) -> None:
    import socket

    import pytest
    from garmin_syncer.auth_server import safe_webhook_post

    resolved_local = [
        (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("8.8.8.8", 443)),
        (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("127.0.0.1", 443))
    ]
    monkeypatch.setattr(socket, "getaddrinfo", lambda *args, **kwargs: resolved_local)
    with pytest.raises(ValueError, match="non-public"):
        safe_webhook_post(
            "https://callback.example/webhook",
            {"Content-Type": "application/json"},
            "{}",
        )


def test_webhook_relay_requires_https_outside_local_test_mode() -> None:
    import pytest
    from garmin_syncer.auth_server import safe_webhook_post

    with pytest.raises(ValueError, match="HTTPS"):
        safe_webhook_post(
            "http://callback.example/webhook",
            {"Content-Type": "application/json"},
            "{}",
        )


def test_webhook_relay_pins_public_ip_uses_tls_hostname_and_does_not_follow_redirects(monkeypatch) -> None:
    import io
    import socket
    import ssl

    import garmin_syncer.auth_server as auth_server

    resolved = []
    connections = []
    responses = [
        b"HTTP/1.1 200 OK\r\nContent-Length: 21\r\nConnection: close\r\n\r\n{\"challenge\":\"ok\"}",
        b"HTTP/1.1 302 Found\r\nLocation: https://127.0.0.1/private\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
    ]

    class FakeSocket:
        def __init__(self, response: bytes) -> None:
            self.response = response
            self.sent = bytearray()

        def sendall(self, data: bytes) -> None:
            self.sent.extend(data)

        def makefile(self, mode: str):
            return io.BytesIO(self.response)

        def close(self) -> None:
            pass

    def resolve(host: str, port: int, **kwargs):
        resolved.append((host, port))
        return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("8.8.8.8", port))]

    def connect_pinned(connection, addresses, tls_context) -> None:
        assert addresses[0][4] == ("8.8.8.8", 443)
        assert tls_context.check_hostname is True
        assert tls_context.verify_mode == ssl.CERT_REQUIRED
        fake_socket = FakeSocket(responses[len(connections)])
        connections.append((connection, fake_socket, tls_context))
        connection.sock = fake_socket

    monkeypatch.setattr(socket, "getaddrinfo", resolve)
    monkeypatch.setattr(auth_server, "_connect_to_resolved_address", connect_pinned)

    success = auth_server.safe_webhook_post(
        "https://bücher.example/hook?mode=verify",
        {"Content-Type": "application/json"},
        "{\"challenge\":\"ok\"}",
    )
    redirect = auth_server.safe_webhook_post(
        "https://bücher.example/hook?mode=verify",
        {"Content-Type": "application/json"},
        "{}",
    )

    assert success == {"status": 200, "ok": True, "body": "{\"challenge\":\"ok\"}"}
    assert redirect["status"] == 302
    assert redirect["ok"] is False
    assert resolved == [("xn--bcher-kva.example", 443), ("xn--bcher-kva.example", 443)]
    assert len(connections) == 2
    for connection, fake_socket, _tls_context in connections:
        request_bytes = fake_socket.sent.decode("iso-8859-1")
        assert connection.host == "xn--bcher-kva.example"
        assert "Host: xn--bcher-kva.example\r\n" in request_bytes
        assert request_bytes.count("POST /hook?mode=verify HTTP/1.1") == 1


def test_webhook_relay_connects_to_resolved_sockaddr_and_uses_tls_hostname(monkeypatch) -> None:
    import socket
    from types import SimpleNamespace

    import garmin_syncer.auth_server as auth_server

    connected = []
    server_names = []

    class FakeSocket:
        def settimeout(self, timeout: float) -> None:
            pass

        def connect(self, sockaddr) -> None:
            connected.append(sockaddr)

        def close(self) -> None:
            pass

    class FakeTlsContext:
        def wrap_socket(self, sock, *, server_hostname: str):
            server_names.append(server_hostname)
            return sock

    fake_socket = FakeSocket()
    monkeypatch.setattr(socket, "socket", lambda family, socktype, proto: fake_socket)
    connection = SimpleNamespace(timeout=10, host="xn--bcher-kva.example", sock=None)
    addresses = [
        (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("8.8.8.8", 443))
    ]

    auth_server._connect_to_resolved_address(connection, addresses, FakeTlsContext())

    assert connected == [("8.8.8.8", 443)]
    assert server_names == ["xn--bcher-kva.example"]
    assert connection.sock is fake_socket
