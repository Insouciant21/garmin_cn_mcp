"""HMAC-SHA256 authenticated internal HTTP server for interactive Web Garmin login & 2-step MFA."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from garminconnect import (
    Garmin,
    GarminConnectAuthenticationError,
    GarminConnectTooManyRequestsError,
)

from .worker_client import sign_ingest_request

logger = logging.getLogger(__name__)

MFA_SESSION_TTL_SECONDS = 300


class MfaSessionStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, tuple[Any, bool, float]] = {}

    def put(self, client_state: Any, is_cn: bool) -> str:
        sid = f"mfa_{secrets.token_urlsafe(24)}"
        now = time.monotonic()
        with self._lock:
            self._prune_locked(now)
            self._sessions[sid] = (client_state, is_cn, now + MFA_SESSION_TTL_SECONDS)
        return sid

    def pop(self, sid: str) -> tuple[Any, bool] | None:
        now = time.monotonic()
        with self._lock:
            self._prune_locked(now)
            entry = self._sessions.pop(sid, None)
            if not entry or entry[2] < now:
                return None
            return entry[0], entry[1]

    def _prune_locked(self, now: float) -> None:
        expired = [k for k, (_, _, exp) in self._sessions.items() if exp < now]
        for k in expired:
            self._sessions.pop(k, None)


def verify_signed_request(
    secret: str,
    method: str,
    path: str,
    body: bytes,
    ts_header: str | None,
    sig_header: str | None,
    max_skew: int = 300,
) -> bool:
    if not secret or not ts_header or not sig_header or not sig_header.startswith("v1="):
        return False
    try:
        ts_num = int(ts_header)
    except ValueError:
        return False
    if abs(int(time.time()) - ts_num) > max_skew:
        return False
    expected = sign_ingest_request(secret, ts_header, method, path, body)
    return hmac.compare_digest(sig_header[3:], expected)


def create_auth_server(
    host: str,
    port: int,
    ingest_secret: str,
) -> ThreadingHTTPServer:
    mfa_store = MfaSessionStore()

    class AuthHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A003
            logger.info("auth_server: " + fmt, *args)

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                self._send_json(200, {"ok": True, "service": "garmin-sync-auth"})
                return
            self._send_json(404, {"error": "Not Found"})

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length") or "0")
            if length > 65536:
                self._send_json(413, {"error": "Payload too large"})
                return
            raw_body = self.rfile.read(length) if length > 0 else b""

            if not verify_signed_request(
                ingest_secret,
                "POST",
                self.path,
                raw_body,
                self.headers.get("X-Ingest-Timestamp"),
                self.headers.get("X-Ingest-Signature"),
            ):
                self._send_json(401, {"error": "Invalid or expired signature"})
                return

            try:
                data = json.loads(raw_body.decode("utf-8"))
            except Exception:  # noqa: BLE001
                self._send_json(400, {"error": "Invalid JSON"})
                return

            if self.path == "/auth/start":
                self._handle_auth_start(data)
            elif self.path == "/auth/mfa":
                self._handle_auth_mfa(data)
            else:
                self._send_json(404, {"error": "Not Found"})

        def _handle_auth_start(self, data: dict[str, Any]) -> None:
            email = str(data.get("email") or "").strip()
            password = str(data.get("password") or "")
            is_cn = bool(data.get("is_cn", True))
            if not email or not password:
                self._send_json(400, {"error": "Email and password are required"})
                return

            try:
                client = Garmin(
                    email=email,
                    password=password,
                    is_cn=is_cn,
                    return_on_mfa=True,
                    verify_login=True,
                )
                status, client_state = client.login()
                if status == "needs_mfa":
                    sid = mfa_store.put(client_state, is_cn)
                    self._send_json(200, {"status": "needs_mfa", "mfa_session_id": sid})
                    return
                tokens_json = client.client.dumps()
                self._send_json(200, {"status": "ok", "tokens_json": tokens_json})
            except GarminConnectTooManyRequestsError as exc:
                self._send_json(429, {"error": f"Garmin 限流，请稍后再试: {exc}"})
            except GarminConnectAuthenticationError as exc:
                self._send_json(401, {"error": f"Garmin 账号或密码错误: {exc}"})
            except Exception as exc:  # noqa: BLE001
                logger.exception("Garmin /auth/start failed")
                self._send_json(500, {"error": f"Garmin 登录失败: {exc}"})

        def _handle_auth_mfa(self, data: dict[str, Any]) -> None:
            sid = str(data.get("mfa_session_id") or "").strip()
            mfa_code = str(data.get("mfa_code") or "").strip()
            if not sid or not mfa_code:
                self._send_json(400, {"error": "mfa_session_id and mfa_code are required"})
                return

            session = mfa_store.pop(sid)
            if not session:
                self._send_json(400, {"error": "MFA 会话已过期，请返回重新输入 Garmin 账号密码"})
                return

            client_state, is_cn = session
            try:
                client = Garmin(is_cn=is_cn, verify_login=True)
                client.resume_login(client_state, mfa_code)
                tokens_json = client.client.dumps()
                self._send_json(200, {"status": "ok", "tokens_json": tokens_json})
            except GarminConnectTooManyRequestsError as exc:
                self._send_json(429, {"error": f"Garmin 限流，请稍后再试: {exc}"})
            except GarminConnectAuthenticationError as exc:
                self._send_json(401, {"error": f"MFA 验证码无效: {exc}"})
            except Exception as exc:  # noqa: BLE001
                logger.exception("Garmin /auth/mfa failed")
                self._send_json(500, {"error": f"MFA 验证失败: {exc}"})

    return ThreadingHTTPServer((host, port), AuthHandler)
