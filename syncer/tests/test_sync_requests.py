import threading
from unittest.mock import Mock

import httpx
import pytest

from garmin_syncer.garmin_client import GarminRateLimitError
from garmin_syncer.models import DailyMetricRecord, IngestBatch
from garmin_syncer.sync_service import GarminSyncService
from garmin_syncer.worker_client import SyncRequestLeaseLostError, WorkerClient


@pytest.fixture
def service(monkeypatch):
    worker = Mock()
    worker.get_known_activity_ids.return_value = set()
    worker.get_known_daily_dates.return_value = set()
    monkeypatch.setattr("garmin_syncer.sync_service.WorkerClient", lambda **kwargs: worker)
    monkeypatch.setattr("garmin_syncer.sync_service.time.sleep", lambda seconds: None)
    sync = GarminSyncService(Mock(command_poll_interval_seconds=5))
    garmin = Mock(token_version="first")
    garmin.fetch_activities_by_date.return_value = []
    garmin.fetch_body_measurements.return_value = []
    garmin.fetch_gear.return_value = []
    garmin.export_tokens_json.return_value = "tokens"
    sync._build_garmin_client = Mock(return_value=(garmin, "UTC", "first"))
    return sync, garmin


def test_resume_token_version_on_next_chunk(service):
    sync, garmin = service
    garmin.fetch_daily_metrics.side_effect = lambda target, **kwargs: DailyMetricRecord(date=target.isoformat())
    sync.worker.push_ingest.side_effect = [{"token_version": "second"}, {"token_version": "third"}]
    sync.backfill(days=15, sync_request_id="job")
    batches = [call.args[0] for call in sync.worker.push_ingest.call_args_list]
    assert [batch.token_version for batch in batches] == ["first", "second"]
    assert all(batch.sync_request_id == "job" for batch in batches)


def test_lease_loss_interrupts_rate_limit_retry(service):
    sync, garmin = service
    lost = threading.Event()

    def rate_limited(*args, **kwargs):
        lost.set()
        raise GarminRateLimitError("429")

    garmin.fetch_daily_metrics.side_effect = rate_limited
    with pytest.raises(SyncRequestLeaseLostError):
        sync.backfill(days=1, sync_request_id="job", lease_lost=lost)
    garmin.fetch_daily_metrics.assert_called_once()
    sync.worker.push_ingest.assert_not_called()


def test_conflict_stops_job_without_reporting_sync_error(service, monkeypatch):
    sync, _ = service
    client = WorkerClient("https://worker.example", "test")
    monkeypatch.setattr(client._http, "post", Mock(return_value=httpx.Response(409)))
    batch = IngestBatch(synced_at="2026-12-19T00:00:00Z", sync_request_id="job")
    sync.sync_once = Mock(side_effect=lambda **kwargs: client.push_ingest(batch))
    try:
        sync._run_user_sync_safely("owner", sync_request_id="job")
        sync.sync_once.assert_called_once()
        sync.worker.report_status.assert_not_called()
        sync.worker.complete_sync_request.assert_not_called()
    finally:
        client.close()
