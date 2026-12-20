"""Garmin China (garmin.cn) client wrapper built on python-garminconnect >= 0.3."""

from __future__ import annotations

import logging
import os
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Callable, TypeVar

from garminconnect import (
    Garmin,
    GarminConnectAuthenticationError,
    GarminConnectConnectionError,
    GarminConnectTooManyRequestsError,
)

from .extractors import (
    extract_activity,
    extract_body_measurements,
    extract_daily_metrics,
    extract_gear_records,
)
from .models import (
    ActivityRecord,
    BodyMeasurementRecord,
    DailyMetricRecord,
    GearRecord,
)

logger = logging.getLogger(__name__)
T = TypeVar("T")


class GarminAuthRequiredError(RuntimeError):
    """Raised when stored Garmin CN tokens are missing or expired and require interactive re-auth."""


class GarminRateLimitError(RuntimeError):
    """Raised when Garmin CN returns HTTP 429 Too Many Requests."""


class GarminCNClient:
    """Thin, fault-tolerant wrapper around garminconnect.Garmin for garmin.cn & garmin.com."""

    def __init__(
        self,
        tokenstore: Path | None = None,
        is_cn: bool = True,
        tokens_json: str | None = None,
        token_version: str | None = None,
    ) -> None:
        self.tokenstore = tokenstore.expanduser() if tokenstore else None
        self.tokens_json = tokens_json
        self.token_version = token_version
        self.is_cn = is_cn
        self._client: Garmin | None = None
        self._profile_number: str | None = None

    def connect(self) -> None:
        """Load persisted garmin_tokens.json (inline JSON or file) and refresh DI OAuth session."""
        source: str | None = self.tokens_json
        if not source:
            if not self.tokenstore:
                raise GarminAuthRequiredError("No Garmin token source configured.")
            token_file = (
                self.tokenstore / "garmin_tokens.json"
                if self.tokenstore.is_dir() or not self.tokenstore.suffix
                else self.tokenstore
            )
            if not token_file.exists():
                raise GarminAuthRequiredError(
                    f"Garmin token file not found at {token_file}. Bind Garmin in web portal or run `garmin-cn-auth`."
                )
            source = str(self.tokenstore)

        client = Garmin(is_cn=self.is_cn, verify_login=True)
        try:
            client.login(source)
        except GarminConnectTooManyRequestsError as exc:
            raise GarminRateLimitError(f"Garmin rate limited during token resume: {exc}") from exc
        except GarminConnectAuthenticationError as exc:
            raise GarminAuthRequiredError(
                f"Garmin token expired or invalid: {exc}. Re-bind in portal."
            ) from exc
        except GarminConnectConnectionError as exc:
            raise RuntimeError(f"Garmin connection error: {exc}") from exc

        self._client = client
        self._persist_tokens()
        self._load_profile_number()

    def export_tokens_json(self) -> str | None:
        if self._client is None:
            return self.tokens_json
        try:
            return self._client.client.dumps()
        except Exception:  # noqa: BLE001
            return self.tokens_json

    def _persist_tokens(self) -> None:
        if self._client is None:
            return
        try:
            self.tokens_json = self._client.client.dumps()
        except Exception:  # noqa: BLE001
            pass
        if not self.tokenstore:
            return
        try:
            target = self.tokenstore
            if not target.suffix:
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
            self._client.client.dump(str(target))
            token_file = target / "garmin_tokens.json" if target.is_dir() else target
            if token_file.exists():
                os.chmod(token_file, 0o600)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to persist refreshed Garmin tokens: %s", exc)

    def _load_profile_number(self) -> None:
        profile = self._safe_call("get_user_profile", lambda c: c.get_user_profile())
        if isinstance(profile, dict):
            num = profile.get("profileId") or profile.get("userProfileId") or profile.get("id")
            if num:
                self._profile_number = str(num)

    @property
    def client(self) -> Garmin:
        if self._client is None:
            self.connect()
        assert self._client is not None
        return self._client

    def _safe_call(self, label: str, fn: Callable[[Garmin], T]) -> T | None:
        try:
            res = fn(self.client)
            return res
        except (GarminAuthRequiredError, GarminRateLimitError):
            raise
        except GarminConnectTooManyRequestsError as exc:
            raise GarminRateLimitError(f"429 Too Many Requests on {label}: {exc}") from exc
        except GarminConnectAuthenticationError as exc:
            raise GarminAuthRequiredError(f"Auth expired on {label}: {exc}") from exc
        except Exception as exc:  # noqa: BLE001
            logger.debug("Optional Garmin call %s failed/empty: %s", label, exc)
            return None

    def fetch_recent_activity_summaries(self, limit: int = 10) -> list[dict[str, Any]]:
        raw = self._safe_call("get_activities", lambda c: c.get_activities(0, limit))
        return raw if isinstance(raw, list) else []

    def fetch_activities_by_date(self, start_date: date, end_date: date) -> list[dict[str, Any]]:
        raw = self._safe_call(
            "get_activities_by_date",
            lambda c: c.get_activities_by_date(start_date.isoformat(), end_date.isoformat()),
        )
        return raw if isinstance(raw, list) else []

    def fetch_activity_full(self, summary: dict[str, Any]) -> ActivityRecord:
        aid = str(summary.get("activityId"))
        sport_key = ((summary.get("activityType") or {}).get("typeKey") or "").lower()

        detail = self._safe_call(f"get_activity({aid})", lambda c: c.get_activity(aid))
        splits = self._safe_call(f"get_activity_splits({aid})", lambda c: c.get_activity_splits(aid))
        hr_zones = self._safe_call(
            f"get_activity_hr_in_timezones({aid})",
            lambda c: c.get_activity_hr_in_timezones(aid),
        )
        weather = self._safe_call(
            f"get_activity_weather({aid})",
            lambda c: c.get_activity_weather(aid),
        )
        gear = self._safe_call(f"get_activity_gear({aid})", lambda c: c.get_activity_gear(aid))

        # Fetch power zones when power exists or sport typically uses power
        power_zones = None
        if summary.get("avgPower") or any(k in sport_key for k in ("cycl", "bik", "run", "row")):
            power_zones = self._safe_call(
                f"get_activity_power_in_timezones({aid})",
                lambda c: c.get_activity_power_in_timezones(aid),
            )

        # Fetch strength/gym exercise sets for fitness/strength workouts
        exercise_sets = None
        if any(k in sport_key for k in ("strength", "hiit", "fitness", "cardio", "pilates", "yoga")):
            exercise_sets = self._safe_call(
                f"get_activity_exercise_sets({aid})",
                lambda c: c.get_activity_exercise_sets(aid),
            )

        self._persist_tokens()
        return extract_activity(
            summary,
            detail=detail if isinstance(detail, dict) else None,
            splits=splits,
            hr_zones=hr_zones,
            power_zones=power_zones,
            exercise_sets=exercise_sets,
            weather=weather,
            gear=gear,
        )

    def fetch_daily_metrics(
        self,
        target_date: date,
        *,
        include_advanced: bool = True,
        fast_historical: bool = False,
        include_lactate: bool = False,
    ) -> DailyMetricRecord:
        cdate = target_date.isoformat()
        user_summary = self._safe_call(f"get_user_summary({cdate})", lambda c: c.get_user_summary(cdate))
        sleep_data = self._safe_call(f"get_sleep_data({cdate})", lambda c: c.get_sleep_data(cdate))
        hrv_data = self._safe_call(f"get_hrv_data({cdate})", lambda c: c.get_hrv_data(cdate))
        training_status = self._safe_call(
            f"get_training_status({cdate})",
            lambda c: c.get_training_status(cdate),
        )

        training_readiness = None
        body_battery = None
        stress_data = None
        if not fast_historical:
            training_readiness = self._safe_call(
                f"get_training_readiness({cdate})",
                lambda c: c.get_training_readiness(cdate),
            )
            body_battery = self._safe_call(
                f"get_body_battery({cdate})",
                lambda c: c.get_body_battery(cdate, cdate),
            )
            stress_data = self._safe_call(
                f"get_stress_data({cdate})",
                lambda c: c.get_stress_data(cdate),
            )

        max_metrics = None
        endurance_score = None
        hill_score = None
        lactate_threshold = None
        if include_advanced:
            max_metrics = self._safe_call(
                f"get_max_metrics({cdate})",
                lambda c: c.get_max_metrics(cdate),
            )
            if not fast_historical:
                endurance_score = self._safe_call(
                    f"get_endurance_score({cdate})",
                    lambda c: c.get_endurance_score(cdate),
                )
                hill_score = self._safe_call(
                    f"get_hill_score({cdate})",
                    lambda c: c.get_hill_score(cdate),
                )
        if include_lactate:
            lactate_threshold = self._safe_call(
                "get_lactate_threshold",
                lambda c: c.get_lactate_threshold(latest=True),
            )

        self._persist_tokens()
        return extract_daily_metrics(
            cdate,
            user_summary=user_summary if isinstance(user_summary, dict) else None,
            sleep_data=sleep_data if isinstance(sleep_data, dict) else None,
            hrv_data=hrv_data if isinstance(hrv_data, dict) else None,
            training_readiness=training_readiness,
            training_status=training_status if isinstance(training_status, dict) else None,
            body_battery=body_battery if isinstance(body_battery, list) else None,
            stress_data=stress_data if isinstance(stress_data, dict) else None,
            max_metrics=max_metrics,
            endurance_score=endurance_score if isinstance(endurance_score, dict) else None,
            hill_score=hill_score if isinstance(hill_score, dict) else None,
            lactate_threshold=lactate_threshold if isinstance(lactate_threshold, dict) else None,
        )

    def fetch_body_measurements(self, days: int = 30) -> list[BodyMeasurementRecord]:
        end = date.today()
        start = end - timedelta(days=days)
        raw = self._safe_call(
            "get_body_composition",
            lambda c: c.get_body_composition(start.isoformat(), end.isoformat()),
        )
        return extract_body_measurements(raw if isinstance(raw, dict) else None)

    def fetch_gear(self) -> list[GearRecord]:
        if not self._profile_number:
            self._load_profile_number()
        if not self._profile_number:
            return []
        raw_gear = self._safe_call(
            "get_gear",
            lambda c: c.get_gear(self._profile_number or ""),
        )
        gear_items = raw_gear if isinstance(raw_gear, list) else []
        stats_by_uuid: dict[str, dict[str, Any]] = {}
        for g in gear_items:
            uuid = g.get("uuid") if isinstance(g, dict) else None
            if uuid:
                st = self._safe_call(f"get_gear_stats({uuid})", lambda c, u=uuid: c.get_gear_stats(u))
                if isinstance(st, dict):
                    stats_by_uuid[str(uuid)] = st
        return extract_gear_records(gear_items, stats_by_uuid)
