"""HMAC-SHA256 signed HTTP client for pushing multi-user Garmin data to the Cloudflare Worker."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any
from urllib.parse import quote

import httpx

from .models import IngestBatch


class SyncRequestLeaseLostError(RuntimeError):
    pass


def sign_ingest_request(secret: str, timestamp: str, method: str, path: str, body: bytes) -> str:
    """Compute hex HMAC-SHA256 over `<ts>.<METHOD>.<path>.<sha256(body)>`."""
    body_hash = hashlib.sha256(body).hexdigest()
    signing_input = f"{timestamp}.{method.upper()}.{path}.{body_hash}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).hexdigest()


class WorkerClient:
    def __init__(self, base_url: str, ingest_secret: str, timeout: float = 30.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.ingest_secret = ingest_secret
        self._http = httpx.Client(timeout=timeout)

    def close(self) -> None:
        self._http.close()

    def _headers(self, method: str, path: str, body: bytes) -> dict[str, str]:
        ts = str(int(time.time()))
        sig = sign_ingest_request(self.ingest_secret, ts, method, path, body)
        return {
            "Content-Type": "application/json",
            "X-Ingest-Timestamp": ts,
            "X-Ingest-Signature": f"v1={sig}",
        }

    def push_ingest(self, batch: IngestBatch) -> dict[str, Any]:
        path = "/internal/ingest"
        body = batch.model_dump_json().encode("utf-8")
        resp = self._http.post(
            f"{self.base_url}{path}",
            content=body,
            headers=self._headers("POST", path, body),
        )
        if resp.status_code == 409:
            raise SyncRequestLeaseLostError(batch.sync_request_id or batch.user_id)
        resp.raise_for_status()
        return resp.json()

    def list_active_users(self) -> list[dict[str, Any]]:
        path = "/internal/users"
        resp = self._http.get(f"{self.base_url}{path}", headers=self._headers("GET", path, b""))
        resp.raise_for_status()
        return list(resp.json().get("users") or [])

    def get_user_garmin_tokens(self, user_id: str) -> dict[str, Any]:
        path = f"/internal/users/{quote(user_id, safe='')}/garmin-tokens"
        resp = self._http.get(f"{self.base_url}{path}", headers=self._headers("GET", path, b""))
        resp.raise_for_status()
        return resp.json()

    def get_known_activity_ids(self, user_id: str = "owner", limit: int = 100) -> set[str]:
        path = f"/internal/known-activities?user_id={quote(user_id, safe='')}&limit={limit}"
        resp = self._http.get(f"{self.base_url}{path}", headers=self._headers("GET", path, b""))
        resp.raise_for_status()
        return set(resp.json().get("activity_ids") or [])

    def get_known_daily_dates(self, user_id: str = "owner", limit: int = 400) -> set[str]:
        path = f"/internal/known-daily-dates?user_id={quote(user_id, safe='')}&limit={limit}"
        resp = self._http.get(f"{self.base_url}{path}", headers=self._headers("GET", path, b""))
        resp.raise_for_status()
        return set(resp.json().get("dates") or [])

    def claim_next_sync_request(self) -> dict[str, Any] | None:
        path = "/internal/sync-requests/next"
        body = b"{}"
        resp = self._http.post(
            f"{self.base_url}{path}",
            content=body,
            headers=self._headers("POST", path, body),
        )
        resp.raise_for_status()
        return resp.json().get("request")

    def complete_sync_request(self, job_id: str, status: str, result: Any = None) -> None:
        path = "/internal/sync-requests/complete"
        body = json.dumps({"id": job_id, "status": status, "result": result}).encode("utf-8")
        resp = self._http.post(
            f"{self.base_url}{path}",
            content=body,
            headers=self._headers("POST", path, body),
        )
        if resp.status_code == 409:
            raise SyncRequestLeaseLostError(job_id)
        resp.raise_for_status()

    def heartbeat_sync_request(self, job_id: str) -> bool:
        path = "/internal/sync-requests/heartbeat"
        body = json.dumps({"id": job_id}).encode("utf-8")
        resp = self._http.post(
            f"{self.base_url}{path}",
            content=body,
            headers=self._headers("POST", path, body),
        )
        resp.raise_for_status()
        return bool(resp.json().get("active"))

    def report_status(
        self,
        token_status: str,
        last_error: str | None = None,
        user_id: str = "owner",
        token_version: str | None = None,
    ) -> None:
        path = "/internal/syncer-status"
        payload = {
            "user_id": user_id,
            "token_status": token_status,
            "last_error": last_error,
            "token_version": token_version,
        }
        body = json.dumps(payload).encode("utf-8")
        resp = self._http.post(
            f"{self.base_url}{path}",
            content=body,
            headers=self._headers("POST", path, body),
        )
        if resp.status_code == 409:
            raise SyncRequestLeaseLostError(user_id)
        resp.raise_for_status()
