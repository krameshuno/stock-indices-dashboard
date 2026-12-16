"""Collect daily history for the major stock indices from the Yahoo Finance chart API.

Each run fetches the full daily history (open, high, low, close, volume) for every
index in INDICES and rewrites data/indices.csv. The scheduled workflow commits the
file only when the data changed, so each commit is one update of the dashboard.
"""

import csv
import time
import urllib.request
import urllib.error
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent / "data"
OUTPUT_FILE = DATA_DIR / "indices.csv"
API_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range=max&interval=1d"
USER_AGENT = "Mozilla/5.0 (compatible; stock-indices-dashboard/1.0)"

# The major stock market indices tracked by the dashboard.
INDICES = [
    {"symbol": "^GSPC", "name": "S&P 500", "region": "United States", "currency": "USD"},
    {"symbol": "^DJI", "name": "Dow Jones Industrial Average", "region": "United States", "currency": "USD"},
    {"symbol": "^IXIC", "name": "Nasdaq Composite", "region": "United States", "currency": "USD"},
    {"symbol": "^STOXX50E", "name": "EURO STOXX 50", "region": "Europe", "currency": "EUR"},
    {"symbol": "^FTSE", "name": "FTSE 100", "region": "United Kingdom", "currency": "GBP"},
    {"symbol": "^GDAXI", "name": "DAX", "region": "Germany", "currency": "EUR"},
    {"symbol": "^N225", "name": "Nikkei 225", "region": "Japan", "currency": "JPY"},
    {"symbol": "^HSI", "name": "Hang Seng", "region": "Hong Kong", "currency": "HKD"},
]

FIELDS = ["date", "symbol", "name", "region", "currency", "open", "high", "low", "close", "volume"]


def fetch_history(symbol: str, retries: int = 3) -> dict:
    """Return the parsed chart response for one index, retrying on transient errors."""
    url = API_URL.format(symbol=urllib.request.quote(symbol))
    last_error = None
    for attempt in range(retries):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=60) as response:
                import json
                return json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as error:
            last_error = error
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"Could not fetch {symbol}: {last_error}")


def collect() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    rows = []
    failures = []
    for index in INDICES:
        symbol = index["symbol"]
        try:
            payload = fetch_history(symbol)
            result = payload["chart"]["result"][0]
            timestamps = result.get("timestamp", [])
            quote = result["indicators"]["quote"][0]
        except (RuntimeError, KeyError, IndexError) as error:
            print(f"Failed to update {symbol}: {error}")
            failures.append(symbol)
            continue
        for i, timestamp in enumerate(timestamps):
            close = quote["close"][i]
            if close is None:
                continue  # skip days the index did not trade
            rows.append({
                "date": time.strftime("%Y-%m-%d", time.gmtime(timestamp)),
                "symbol": symbol,
                "name": index["name"],
                "region": index["region"],
                "currency": index["currency"],
                "open": quote["open"][i],
                "high": quote["high"][i],
                "low": quote["low"][i],
                "close": close,
                "volume": quote["volume"][i] if quote["volume"][i] is not None else 0,
            })
        print(f"Updated {symbol} ({index['name']}): {len(timestamps)} trading days")
    if not rows:
        raise RuntimeError("No data collected for any index")
    rows.sort(key=lambda row: (row["date"], row["symbol"]))
    with OUTPUT_FILE.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {len(rows)} rows to {OUTPUT_FILE}")
    if failures:
        raise SystemExit(f"Failed indices: {', '.join(failures)}")


if __name__ == "__main__":
    collect()
