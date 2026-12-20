"""Multi-user orchestration service for Garmin syncing, background 365-day backfills, and Web MFA auth server."""

from __future__ import annotations

import logging
import signal
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from . import __version__
from .auth_server import create_auth_server
from .config import SyncerSettings
from .garmin_client import GarminAuthRequiredError, GarminCNClient, GarminRateLimitError
from .models import (
    ActivityRecord,
    BodyMeasurementRecord,
    DailyMetricRecord,
    GearRecord,
    IngestBatch,
)
from .worker_client import SyncRequestLeaseLostError, WorkerClient

logger = logging.getLogger(__name__)


def _ensure_sync_request_active(lease_lost: threading.Event | None) -> None:
    if lease_lost is not None and lease_lost.is_set():
        raise SyncRequestLeaseLostError("Sync request lease is no longer active")


class GarminSyncService:
    def __init__(self, settings: SyncerSettings) -> None:
        self.settings = settings
        self.worker = WorkerClient(
            base_url=settings.normalized_worker_url,
            ingest_secret=settings.ingest_secret,
            timeout=settings.request_timeout_seconds,
        )
        self._last_slow_sync_by_user: dict[str, float] = {}
        self._next_sync_by_user: dict[str, float] = {}
        self._backoff_by_user: dict[str, int] = {}
        self._auth_alerted_users: set[str] = set()
        self._stop_requested = False
        self._sync_token_version: str | None = None

    def _local_today(self, tz_name: str) -> date:
        try:
            tz = ZoneInfo(tz_name)
        except Exception:  # noqa: BLE001
            tz = ZoneInfo(self.settings.timezone)
        return datetime.now(tz).date()

    def _utc_now_iso(self) -> str:
        return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    def _send_alert(self, title: str, message: str) -> None:
        if not self.settings.alert_webhook_url:
            return
        try:
            httpx.post(
                self.settings.alert_webhook_url,
                json={"title": title, "message": message, "source": "garmin-cn-syncer"},
                timeout=10.0,
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to send alert webhook: %s", exc)

    def _build_garmin_client(self, user_id: str) -> tuple[GarminCNClient, str, str | None]:
        """Fetch decrypted per-user tokens from Worker (falling back to local file for owner)."""
        tz_name = self.settings.timezone
        is_cn = self.settings.garmin_is_cn
        tokens_json: str | None = None
        token_version: str | None = None

        try:
            info = self.worker.get_user_garmin_tokens(user_id)
            is_cn = bool(info.get("is_cn", True))
            tz_name = str(info.get("timezone") or tz_name)
            tokens_json = info.get("tokens_json")
            token_version = info.get("token_version")
        except Exception as exc:  # noqa: BLE001
            if user_id != "owner":
                raise
            logger.debug("Could not fetch DB tokens for owner, using local tokenstore: %s", exc)

        self._sync_token_version = token_version
        if tokens_json:
            return GarminCNClient(tokens_json=tokens_json, is_cn=is_cn, token_version=token_version), tz_name, token_version

        if user_id == "owner" and token_version is None:
            return (
                GarminCNClient(tokenstore=self.settings.garmin_tokenstore, is_cn=is_cn),
                tz_name,
                None,
            )

        raise GarminAuthRequiredError(f"User {user_id} has not linked a Garmin account yet.")

    def sync_once(
        self,
        *,
        user_id: str = "owner",
        lookback_days: int | None = None,
        is_backfill: bool = False,
        force_slow_metrics: bool = False,
        sync_request_id: str | None = None,
        lease_lost: threading.Event | None = None,
    ) -> dict[str, Any]:
        garmin, tz_name, _ = self._build_garmin_client(user_id)
        days = lookback_days if lookback_days is not None else self.settings.daily_lookback_days
        today = self._local_today(tz_name)

        known_ids: set[str] = set()
        if not is_backfill:
            try:
                known_ids = self.worker.get_known_activity_ids(user_id=user_id, limit=100)
            except Exception as exc:  # noqa: BLE001
                logger.warning("[%s] Could not fetch known activity IDs: %s", user_id, exc)

        if is_backfill:
            start_d = today - timedelta(days=days)
            summaries = garmin.fetch_activities_by_date(start_d, today)
        else:
            summaries = garmin.fetch_recent_activity_summaries(
                limit=self.settings.recent_activity_limit
            )

        activities: list[ActivityRecord] = []
        for s in summaries:
            _ensure_sync_request_active(lease_lost)
            aid = str(s.get("activityId") or "")
            if not aid:
                continue
            if not is_backfill and aid in known_ids:
                continue
            logger.info("[%s] Fetching detail for activity %s (%s)", user_id, aid, s.get("activityName"))
            activities.append(garmin.fetch_activity_full(s))

        daily_metrics: list[DailyMetricRecord] = []
        for offset in range(max(1, days)):
            _ensure_sync_request_active(lease_lost)
            target = today - timedelta(days=offset)
            daily_metrics.append(
                garmin.fetch_daily_metrics(
                    target,
                    include_advanced=(offset == 0),
                    include_lactate=(offset == 0),
                )
            )

        now_mono = time.monotonic()
        last_slow = self._last_slow_sync_by_user.get(user_id, 0.0)
        include_slow = (
            force_slow_metrics
            or is_backfill
            or (now_mono - last_slow) >= self.settings.slow_metrics_interval_seconds
        )
        body_measurements: list[BodyMeasurementRecord] = []
        gear: list[GearRecord] = []
        if include_slow:
            body_measurements = garmin.fetch_body_measurements(days=max(30, days))
            gear = garmin.fetch_gear()
            self._last_slow_sync_by_user[user_id] = now_mono

        batch = IngestBatch(
            user_id=user_id,
            syncer_version=__version__,
            synced_at=self._utc_now_iso(),
            token_status="ok",
            is_backfill=is_backfill,
            sync_request_id=sync_request_id,
            refreshed_tokens_json=garmin.export_tokens_json(),
            token_version=garmin.token_version,
            activities=activities,
            daily_metrics=daily_metrics,
            body_measurements=body_measurements,
            gear=gear,
        )
        _ensure_sync_request_active(lease_lost)
        result = self.worker.push_ingest(batch)
        logger.info(
            "[%s] Synced batch: %d new activities, %d daily, %d body, %d gear -> %s",
            user_id,
            len(activities),
            len(daily_metrics),
            len(body_measurements),
            len(gear),
            result,
        )
        return result

    def backfill(
        self,
        days: int = 365,
        *,
        user_id: str = "owner",
        sync_request_id: str | None = None,
        lease_lost: threading.Event | None = None,
    ) -> dict[str, int]:
        """Chunked, resumable, rate-limit-friendly historical backfill for a single user."""
        _ensure_sync_request_active(lease_lost)
        garmin, tz_name, _ = self._build_garmin_client(user_id)
        today = self._local_today(tz_name)
        start_d = today - timedelta(days=days)

        def push_chunk(batch: IngestBatch) -> None:
            _ensure_sync_request_active(lease_lost)
            result = self.worker.push_ingest(batch)
            if result.get("token_version"):
                garmin.token_version = result["token_version"]
                self._sync_token_version = garmin.token_version

        known_activities = self.worker.get_known_activity_ids(user_id=user_id, limit=1000)
        known_dates = self.worker.get_known_daily_dates(user_id=user_id, limit=max(400, days + 30))
        logger.info(
            "[%s] Starting chunked %d-day backfill (%s..%s). Existing: %d activities, %d daily.",
            user_id,
            days,
            start_d.isoformat(),
            today.isoformat(),
            len(known_activities),
            len(known_dates),
        )

        summaries = garmin.fetch_activities_by_date(start_d, today)
        pending_summaries = [
            s for s in summaries if str(s.get("activityId") or "") not in known_activities
        ]
        logger.info(
            "[%s] Found %d activities in range (%d new).",
            user_id,
            len(summaries),
            len(pending_summaries),
        )

        total_activities_pushed = 0
        act_chunk: list[ActivityRecord] = []
        for idx, s in enumerate(pending_summaries, start=1):
            _ensure_sync_request_active(lease_lost)
            aid = str(s.get("activityId") or "")
            if not aid:
                continue
            logger.info(
                "[%s][Activity %d/%d] Fetching %s (%s)",
                user_id,
                idx,
                len(pending_summaries),
                aid,
                s.get("activityName"),
            )
            act_chunk.append(garmin.fetch_activity_full(s))
            if len(act_chunk) >= 15 or idx == len(pending_summaries):
                _ensure_sync_request_active(lease_lost)
                push_chunk(
                    IngestBatch(
                        user_id=user_id,
                        syncer_version=__version__,
                        synced_at=self._utc_now_iso(),
                        token_status="ok",
                        is_backfill=True,
                        sync_request_id=sync_request_id,
                        refreshed_tokens_json=garmin.export_tokens_json(),
                        token_version=garmin.token_version,
                        activities=act_chunk,
                    )
                )
                total_activities_pushed += len(act_chunk)
                act_chunk = []
                time.sleep(0.5)

        body_measurements = garmin.fetch_body_measurements(days=days)
        gear = garmin.fetch_gear()
        _ensure_sync_request_active(lease_lost)
        if body_measurements or gear:
            push_chunk(
                IngestBatch(
                    user_id=user_id,
                    syncer_version=__version__,
                    synced_at=self._utc_now_iso(),
                    token_status="ok",
                    is_backfill=True,
                    sync_request_id=sync_request_id,
                    refreshed_tokens_json=garmin.export_tokens_json(),
                    token_version=garmin.token_version,
                    body_measurements=body_measurements,
                    gear=gear,
                )
            )

        pending_offsets = [
            offset
            for offset in range(days)
            if (today - timedelta(days=offset)).isoformat() not in known_dates
        ]
        logger.info("[%s] Daily metrics to backfill: %d missing days", user_id, len(pending_offsets))

        total_daily_pushed = 0
        daily_chunk: list[DailyMetricRecord] = []
        for idx, offset in enumerate(pending_offsets, start=1):
            _ensure_sync_request_active(lease_lost)
            target = today - timedelta(days=offset)
            is_fast = offset >= 7
            include_adv = offset == 0 or (offset % 7 == 0)
            while not self._stop_requested:
                _ensure_sync_request_active(lease_lost)
                try:
                    rec = garmin.fetch_daily_metrics(
                        target,
                        include_advanced=include_adv,
                        fast_historical=is_fast,
                        include_lactate=(offset == 0),
                    )
                    break
                except GarminRateLimitError as exc:
                    logger.warning("[%s] 429 on %s (%s); sleeping 60s...", user_id, target, exc)
                    if lease_lost is None:
                        time.sleep(60)
                    elif lease_lost.wait(60):
                        raise SyncRequestLeaseLostError(sync_request_id) from exc
            else:
                raise InterruptedError("Backfill stopped before completion")
            daily_chunk.append(rec)

            if len(daily_chunk) >= 14 or idx == len(pending_offsets):
                _ensure_sync_request_active(lease_lost)
                push_chunk(
                    IngestBatch(
                        user_id=user_id,
                        syncer_version=__version__,
                        synced_at=self._utc_now_iso(),
                        token_status="ok",
                        is_backfill=True,
                        sync_request_id=sync_request_id,
                        refreshed_tokens_json=garmin.export_tokens_json(),
                        token_version=garmin.token_version,
                        daily_metrics=daily_chunk,
                    )
                )
                total_daily_pushed += len(daily_chunk)
                logger.info(
                    "[%s][Daily %d/%d] Pushed chunk through %s",
                    user_id,
                    total_daily_pushed,
                    len(pending_offsets),
                    target.isoformat(),
                )
                daily_chunk = []
                time.sleep(0.5)

        _ensure_sync_request_active(lease_lost)
        return {
            "activities_pushed": total_activities_pushed,
            "daily_pushed": total_daily_pushed,
            "body_pushed": len(body_measurements),
            "gear_pushed": len(gear),
        }

    def _run_user_sync_safely(
        self,
        user_id: str,
        *,
        job_type: str = "incremental",
        lookback_days: int | None = None,
        sync_request_id: str | None = None,
    ) -> None:
        backoff = self._backoff_by_user.get(user_id, 60)
        self._sync_token_version = None
        heartbeat_stop = threading.Event()
        lease_lost = threading.Event()

        def cancel_sync(reason: Exception) -> None:
            logger.warning("[%s] Aborting superseded sync: %s", user_id, reason)
            self._next_sync_by_user[user_id] = time.monotonic() + self.settings.command_poll_interval_seconds

        def report_failure(status: str, error: Exception) -> bool:
            try:
                _ensure_sync_request_active(lease_lost)
                if sync_request_id:
                    self.worker.complete_sync_request(sync_request_id, "failed", {"error": str(error)})
                self.worker.report_status(
                    status, str(error), user_id=user_id, token_version=self._sync_token_version
                )
            except SyncRequestLeaseLostError as conflict:
                cancel_sync(conflict)
                return False
            except Exception as failure:
                logger.warning("[%s] Could not report sync failure: %s", user_id, failure)
            return True

        heartbeat_thread: threading.Thread | None = None
        if sync_request_id:
            def keep_sync_request_alive() -> None:
                while not heartbeat_stop.wait(5 * 60):
                    try:
                        if not self.worker.heartbeat_sync_request(sync_request_id):
                            logger.warning("Sync request lease is no longer active: %s", sync_request_id)
                            lease_lost.set()
                            return
                    except Exception as exc:  # noqa: BLE001
                        logger.warning("Could not renew sync request lease %s: %s", sync_request_id, exc)

            heartbeat_thread = threading.Thread(
                target=keep_sync_request_alive,
                daemon=True,
                name=f"sync-request-heartbeat-{sync_request_id}",
            )
            heartbeat_thread.start()
        try:
            if job_type == "backfill":
                res = self.backfill(
                    days=lookback_days or 365,
                    user_id=user_id,
                    sync_request_id=sync_request_id,
                    lease_lost=lease_lost if sync_request_id else None,
                )
                if sync_request_id:
                    _ensure_sync_request_active(lease_lost)
                    self.worker.complete_sync_request(sync_request_id, "completed", res)
            else:
                self.sync_once(
                    user_id=user_id,
                    lookback_days=lookback_days,
                    is_backfill=False,
                    sync_request_id=sync_request_id,
                    lease_lost=lease_lost if sync_request_id else None,
                )
            self._next_sync_by_user[user_id] = time.monotonic() + self.settings.poll_interval_seconds
            self._backoff_by_user[user_id] = 60
            self._auth_alerted_users.discard(user_id)
        except SyncRequestLeaseLostError as exc:
            cancel_sync(exc)
        except GarminRateLimitError as exc:
            logger.warning("[%s] Rate limited: %s (backing off %ds)", user_id, exc, backoff)
            if not report_failure("rate_limited", exc):
                return
            self._next_sync_by_user[user_id] = time.monotonic() + backoff
            self._backoff_by_user[user_id] = min(backoff * 2, self.settings.max_backoff_seconds)
        except GarminAuthRequiredError as exc:
            logger.error("[%s] Garmin auth expired/missing: %s", user_id, exc)
            if not report_failure("auth_expired", exc):
                return
            if user_id not in self._auth_alerted_users:
                self._send_alert(f"Garmin Token 过期 ({user_id})", str(exc))
                self._auth_alerted_users.add(user_id)
            self._next_sync_by_user[user_id] = time.monotonic() + self.settings.max_backoff_seconds
        except Exception as exc:  # noqa: BLE001
            logger.exception("[%s] Unexpected sync error: %s", user_id, exc)
            if not report_failure("error", exc):
                return
            self._next_sync_by_user[user_id] = time.monotonic() + min(backoff, 300)
            self._backoff_by_user[user_id] = min(backoff * 2, self.settings.max_backoff_seconds)
        finally:
            if heartbeat_thread:
                heartbeat_stop.set()
                heartbeat_thread.join(timeout=2)

    def run_daemon(self) -> None:
        """Continuous multi-user daemon loop + internal HMAC-signed Web Garmin Auth/MFA HTTP server."""

        auth_server = None
        if self.settings.enable_auth_server:
            auth_server = create_auth_server(
                self.settings.auth_server_host,
                self.settings.auth_server_port,
                self.settings.ingest_secret,
            )
            t = threading.Thread(target=auth_server.serve_forever, daemon=True, name="garmin-auth-http")
            t.start()
            logger.info(
                "Started internal Garmin Auth/MFA HTTP server on %s:%d",
                self.settings.auth_server_host,
                self.settings.auth_server_port,
            )

        def _handle_stop(signum: int, _frame: Any) -> None:
            logger.info("Received signal %s, shutting down gracefully...", signum)
            self._stop_requested = True
            if auth_server is not None:
                threading.Thread(target=auth_server.shutdown, daemon=True).start()

        signal.signal(signal.SIGTERM, _handle_stop)
        signal.signal(signal.SIGINT, _handle_stop)

        logger.info(
            "Starting multi-user Garmin sync daemon (poll=%ds, command_poll=%ds)",
            self.settings.poll_interval_seconds,
            self.settings.command_poll_interval_seconds,
        )

        while not self._stop_requested:
            # 1. Process any queued sync/backfill requests immediately (FIFO)
            try:
                pending_req = self.worker.claim_next_sync_request()
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to poll /internal/sync-requests/next: %s", exc)
                pending_req = None

            if isinstance(pending_req, dict):
                uid = str(pending_req.get("user_id") or "owner")
                jtype = str(pending_req.get("job_type") or "incremental")
                ldays = int(pending_req.get("lookback_days") or self.settings.daily_lookback_days)
                logger.info("Processing queued %s job %s for user %s (%d days)", jtype, pending_req.get("id"), uid, ldays)
                self._run_user_sync_safely(
                    uid,
                    job_type=jtype,
                    lookback_days=ldays,
                    sync_request_id=str(pending_req.get("id")),
                )
                continue

            # 2. Check scheduled staggered syncs across all active users
            try:
                active_users = self.worker.list_active_users()
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to fetch /internal/users: %s", exc)
                active_users = [{"user_id": "owner"}]

            now = time.monotonic()
            for idx, u in enumerate(active_users):
                if self._stop_requested:
                    break
                uid = str(u.get("user_id") or "owner")
                if uid not in self._next_sync_by_user:
                    # Stagger initial syncs by 10s per user so friends don't burst Garmin together
                    self._next_sync_by_user[uid] = now + idx * 10
                if now >= self._next_sync_by_user[uid]:
                    self._run_user_sync_safely(uid, job_type="incremental")
                    time.sleep(2.0)

            sleep_end = time.monotonic() + self.settings.command_poll_interval_seconds
            while not self._stop_requested and time.monotonic() < sleep_end:
                time.sleep(min(2.0, max(0.1, sleep_end - time.monotonic())))

        self.worker.close()
        logger.info("Garmin multi-user sync daemon exited.")
