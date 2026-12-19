"""HMAC-SHA256 authenticated internal HTTP server for interactive Web Garmin login & 2-step MFA."""

from __future__ import annotations

import hashlib
import http.client
import hmac
import ipaddress
import json
import logging
import secrets
import socket
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlsplit

from garminconnect import (
    Garmin,
    GarminConnectAuthenticationError,
    GarminConnectTooManyRequestsError,
)

from .worker_client import sign_ingest_request

logger = logging.getLogger(__name__)

MFA_SESSION_TTL_SECONDS = 300
MAX_WEBHOOK_BYTES = 262_144
MAX_WEBHOOK_RESPONSE_BYTES = 501
WEBHOOK_TIMEOUT_SECONDS = 10


def _is_public_address(address: str) -> bool:
    parsed = ipaddress.ip_address(address.split("%", 1)[0])
    if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped:
        parsed = parsed.ipv4_mapped
    return parsed.is_global


def _ascii_hostname(hostname: str) -> str:
    if ":" in hostname:
        return hostname
    try:
        ipaddress.ip_address(hostname)
        return hostname
    except ValueError:
        try:
            return hostname.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise ValueError("Invalid webhook hostname") from exc


def safe_webhook_post(
    raw_url: str,
    headers: dict[str, str],
    body: str,
    *,
    allow_local: bool = False,
) -> dict[str, Any]:
    parsed = urlsplit(raw_url)
    if parsed.scheme != ("http" if allow_local else "https") and not (allow_local and parsed.scheme == "https"):
        raise ValueError("Webhook relay requires HTTPS")
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Invalid webhook URL")
    hostname = _ascii_hostname(parsed.hostname)
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError as exc:
        raise ValueError("Invalid webhook port") from exc
    if port < 1 or port > 65535:
        raise ValueError("Invalid webhook port")
    body_bytes = body.encode("utf-8")
    if len(body_bytes) > MAX_WEBHOOK_BYTES:
        raise ValueError("Webhook body exceeds 256 KiB")
    if len(raw_url) > 4096 or len(headers) > 32:
        raise ValueError("Webhook request metadata is too large")
    for name, value in headers.items():
        if not isinstance(name, str) or not isinstance(value, str) or any(ch in name + value for ch in "\r\n"):
            raise ValueError("Invalid webhook header")
        if name.lower() in {"host", "content-length", "connection"}:
            raise ValueError("Webhook relay controls transport headers")

    try:
        addresses = socket.getaddrinfo(
            hostname, port, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP
        )
    except OSError as exc:
        raise OSError("Webhook hostname resolution failed") from exc
    if not addresses:
        raise OSError("Webhook hostname has no addresses")
    if not allow_local and any(not _is_public_address(item[4][0]) for item in addresses):
        raise ValueError("Webhook hostname resolves to a non-public address")

    class PinnedHTTPConnection(http.client.HTTPConnection):
        def connect(self) -> None:
            _connect_to_resolved_address(self, addresses, None)

    class PinnedHTTPSConnection(http.client.HTTPSConnection):
        def connect(self) -> None:
            _connect_to_resolved_address(self, addresses, self._context)

    connection_type = PinnedHTTPSConnection if parsed.scheme == "https" else PinnedHTTPConnection
    connection = connection_type(hostname, port, timeout=WEBHOOK_TIMEOUT_SECONDS)
    target = parsed.path or "/"
    if parsed.query:
        target += f"?{parsed.query}"
    request_headers = dict(headers)
    request_headers["Content-Length"] = str(len(body_bytes))
    request_headers["Connection"] = "close"
    try:
        connection.request("POST", target, body=body_bytes, headers=request_headers)
        response = connection.getresponse()
        response_body = response.read(MAX_WEBHOOK_RESPONSE_BYTES).decode("utf-8", errors="replace")
        return {
            "status": response.status,
            "ok": 200 <= response.status < 300,
            "body": response_body,
        }
    finally:
        connection.close()


def _connect_to_resolved_address(
    connection: http.client.HTTPConnection,
    addresses: list[tuple[Any, ...]],
    tls_context: ssl.SSLContext | None,
) -> None:
    last_error: OSError | None = None
    for family, socktype, proto, _canonname, sockaddr in addresses:
        sock = socket.socket(family, socktype, proto)
        sock.settimeout(connection.timeout)
        try:
            sock.connect(sockaddr)
            if tls_context is not None:
                sock = tls_context.wrap_socket(sock, server_hostname=connection.host)
            connection.sock = sock
            return
        except OSError as exc:
            last_error = exc
            sock.close()
    if last_error:
        raise last_error
    raise OSError("Webhook hostname has no connectable addresses")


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
            max_length = 2 * 1024 * 1024 if self.path == "/auth/webhook" else 65536
            if length > max_length:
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
            elif self.path == "/auth/webhook":
                self._handle_webhook(data)
            else:
                self._send_json(404, {"error": "Not Found"})

        def _handle_webhook(self, data: dict[str, Any]) -> None:
            url = data.get("url")
            headers = data.get("headers")
            body = data.get("body")
            allow_local = data.get("allow_local") is True
            if not isinstance(url, str) or not isinstance(headers, dict) or not isinstance(body, str):
                self._send_json(400, {"error": "Invalid webhook relay request"})
                return
            try:
                result = safe_webhook_post(url, headers, body, allow_local=allow_local)
                self._send_json(200, result)
            except (ValueError, OSError, ssl.SSLError, http.client.HTTPException) as exc:
                self._send_json(502, {"error": str(exc)[:300]})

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
