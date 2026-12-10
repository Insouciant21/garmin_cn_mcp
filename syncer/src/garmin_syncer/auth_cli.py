"""Interactive CLI for initial Garmin CN login and token generation (`garmin_tokens.json`)."""

from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

from garminconnect import Garmin


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Authenticate with Garmin China (garmin.cn) and save garmin_tokens.json",
    )
    parser.add_argument(
        "--tokenstore",
        default=os.getenv("GARMIN_TOKENSTORE", "./tokens"),
        help="Directory where garmin_tokens.json will be saved (default: ./tokens)",
    )
    parser.add_argument(
        "--global-region",
        action="store_true",
        help="Use global garmin.com instead of garmin.cn",
    )
    parser.add_argument("--email", default=os.getenv("GARMIN_EMAIL"), help="Garmin account email")
    args = parser.parse_args()

    is_cn = not args.global_region
    email = args.email or input("Garmin CN Email: ").strip()
    password = getpass.getpass("Garmin CN Password: ")

    def prompt_mfa() -> str:
        return input("Enter MFA verification code (email/SMS/authenticator): ").strip()

    print(f"Logging in to {'garmin.cn' if is_cn else 'garmin.com'} via curl_cffi TLS impersonation...")
    client = Garmin(email=email, password=password, is_cn=is_cn, prompt_mfa=prompt_mfa)
    try:
        client.login()
    except Exception as exc:  # noqa: BLE001
        print(f"Login failed: {exc}", file=sys.stderr)
        sys.exit(1)

    token_dir = Path(args.tokenstore).expanduser()
    token_dir.mkdir(parents=True, exist_ok=True)
    client.client.dump(str(token_dir))
    token_file = token_dir / "garmin_tokens.json"
    if token_file.exists():
        os.chmod(token_file, 0o600)

    profile = client.get_full_name() or "(unknown)"
    print(f"Authenticated successfully as: {profile}")
    print(f"Saved token file to: {token_file} (mode 0600)")
    print("Next step: copy garmin_tokens.json to <your-syncer-host>:/opt/garmin-cn-syncer/tokens/garmin_tokens.json")


if __name__ == "__main__":
    main()
