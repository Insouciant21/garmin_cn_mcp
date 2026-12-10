"""CLI entrypoint for running Garmin multi-user Syncer (`--once`, `--backfill-days`, `--daemon`)."""

from __future__ import annotations

import argparse
import logging
import sys

from .config import SyncerSettings
from .sync_service import GarminSyncService


def main() -> None:
    parser = argparse.ArgumentParser(description="Garmin multi-user syncer for Cloudflare Worker MCP")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="Run a single incremental sync and exit")
    mode.add_argument(
        "--backfill-days",
        type=int,
        metavar="N",
        help="Backfill the past N days of activities, daily metrics, body measurements, and gear",
    )
    mode.add_argument("--daemon", action="store_true", help="Run continuously as a multi-user daemon + Web MFA auth server")
    parser.add_argument("--user-id", default="owner", help="Target user_id for --once or --backfill-days (default: owner)")
    parser.add_argument("--force-slow", action="store_true", help="Force syncing body composition and gear")
    args = parser.parse_args()

    settings = SyncerSettings()
    logging.basicConfig(
        level=getattr(logging, settings.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )

    if not settings.ingest_secret:
        logging.error("INGEST_SECRET must be set in environment or .env")
        sys.exit(2)

    service = GarminSyncService(settings)
    if args.backfill_days is not None:
        result = service.backfill(days=args.backfill_days, user_id=args.user_id)
        logging.info("Backfill complete: %s", result)
    elif args.once:
        service.sync_once(user_id=args.user_id, force_slow_metrics=args.force_slow)
    else:
        service.run_daemon()


if __name__ == "__main__":
    main()
