"""Publish the web page to Firebase Hosting when its code or data has changed.

The Firebase key is a secret of the krameshuno.github.io repository, so its workflow
firebase_hosting.yml runs this every 5 minutes. When nothing changed, it only reads one small
file from the site. An update therefore reaches Firebase within about 5 minutes.
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

SITE = os.environ.get("STOCKS_SITE", "world-stock-indices")
URL = f"https://{SITE}.web.app"
FOLDER = Path(__file__).parent
PAGES = ["index.html", "style.css", "config.js", "app.js", "chat_widget.js", "chat_widget.css", "chat.js", "data/indices.csv"]
HEADERS = {"**": {"Cache-Control": "no-cache"}}      # browsers ask for a newer copy every time


def build() -> tuple[dict[str, bytes], dict]:
    files = {f"/{name}": (FOLDER / name).read_bytes() for name in PAGES}
    with open(FOLDER / "data/indices.csv", newline="", encoding="utf-8") as handle:
        newest = max(row["date"] for row in csv.DictReader(handle))
    digest = hashlib.sha256(b"".join(path.encode() + hashlib.sha256(files[path]).digest() for path in sorted(files))
                            + json.dumps(HEADERS).encode())
    return files, {"content": digest.hexdigest(), "data_through": newest}


def published() -> dict:
    """What the site has now, or {} when it does not exist or cannot say."""
    try:
        response = requests.get(f"{URL}/version.json", timeout=20)
        return response.json() if response.ok else {}
    except (requests.RequestException, ValueError):
        return {}


def main() -> int:
    files, version = build()
    current = published()
    if current.get("content") == version["content"]:
        print(f"{URL} already has the newest page and data (through {version['data_through']})")
        return 0
    from hosting import Site
    version["published_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    files["/version.json"] = json.dumps(version).encode()
    for attempt in range(3):
        try:
            site = Site(SITE, os.environ["FIREBASE_SERVICE_ACCOUNT"])
            if not current:
                site.create_if_missing()
            site.publish(files, HEADERS)
            print(f"Published {URL} with data through {version['data_through']}")
            return 0
        except Exception as err:
            print(f"::warning::Try {attempt + 1} failed: {type(err).__name__}: {err}")
            if attempt < 2:
                time.sleep(10)
    print(f"::error::{URL} was not updated; the next run tries again")
    return 1


if __name__ == "__main__":
    sys.exit(main())
