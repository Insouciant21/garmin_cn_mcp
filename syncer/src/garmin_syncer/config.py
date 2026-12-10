"""Configuration for Garmin CN Syncer."""

from __future__ import annotations

from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class SyncerSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    garmin_is_cn: bool = Field(default=True, alias="GARMIN_IS_CN")
    garmin_tokenstore: Path = Field(
        default=Path("/data/garmin_tokens"),
        alias="GARMIN_TOKENSTORE",
    )
    worker_base_url: str = Field(
        default="https://garmin.example.com",
        alias="WORKER_BASE_URL",
    )
    ingest_secret: str = Field(
        default="",
        alias="INGEST_SECRET",
    )
    timezone: str = Field(default="Asia/Shanghai", alias="TIMEZONE")

    poll_interval_seconds: int = Field(default=900, alias="POLL_INTERVAL_SECONDS")
    command_poll_interval_seconds: int = Field(
        default=15,
        alias="COMMAND_POLL_INTERVAL_SECONDS",
    )
    auth_server_host: str = Field(default="0.0.0.0", alias="AUTH_SERVER_HOST")
    auth_server_port: int = Field(default=18790, alias="AUTH_SERVER_PORT")
    enable_auth_server: bool = Field(default=True, alias="ENABLE_AUTH_SERVER")
    recent_activity_limit: int = Field(default=10, alias="RECENT_ACTIVITY_LIMIT")
    daily_lookback_days: int = Field(default=2, alias="DAILY_LOOKBACK_DAYS")
    initial_backfill_days: int = Field(default=30, alias="INITIAL_BACKFILL_DAYS")
    slow_metrics_interval_seconds: int = Field(
        default=21600,
        alias="SLOW_METRICS_INTERVAL_SECONDS",
    )
    max_backoff_seconds: int = Field(default=3600, alias="MAX_BACKOFF_SECONDS")
    request_timeout_seconds: float = Field(default=30.0, alias="REQUEST_TIMEOUT_SECONDS")
    alert_webhook_url: str | None = Field(default=None, alias="ALERT_WEBHOOK_URL")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")

    @property
    def normalized_worker_url(self) -> str:
        return self.worker_base_url.rstrip("/")
