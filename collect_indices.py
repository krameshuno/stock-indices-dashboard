"""Collect daily history for the major stock indices from the Yahoo Finance chart API.

Each run fetches the daily history (open, high, low, close, volume) for every index in
INDICES and rewrites data/indices.csv. The file keeps every trading day of the last
five years, and one row per month (its last trading day) before that, so the page stays
quick to load. The scheduled workflow commits the file only when the data changed, so
each commit is one update of the dashboard.
"""

import csv
import json
import time
import urllib.request
import urllib.error
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent / "data"
OUTPUT_FILE = DATA_DIR / "indices.csv"
# Ask for explicit dates: with range=max, Yahoo ignores interval=1d and sends monthly or
# quarterly rows, which breaks every daily, weekly, and monthly change.
API_URL = ("https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
           "?period1={start}&period2={end}&interval=1d")
HISTORY_START = 441763200  # 1984-01-01 UTC
DAILY_DAYS = 5 * 365 + 40  # covers the dashboard's 5-year range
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
    url = API_URL.format(symbol=urllib.request.quote(symbol), start=HISTORY_START,
                         end=int(time.time()) + 86400)
    last_error = None
    for attempt in range(retries):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as error:
            last_error = error
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"Could not fetch {symbol}: {last_error}")


def thin_history(rows: list) -> list:
    """Keep recent rows daily and older rows monthly, with one row per date."""
    by_date = {row["date"]: row for row in rows}  # Yahoo can repeat today; the last one wins
    cutoff = time.strftime("%Y-%m-%d", time.gmtime(time.time() - DAILY_DAYS * 86400))
    kept = {}
    for day in sorted(by_date):
        kept[day if day >= cutoff else day[:7]] = by_date[day]
    return list(kept.values())


def add_latest(rows: list, meta: dict, offset: int) -> None:
    """Use Yahoo's own quote for the latest day, whose daily row can be late or missing."""
    price, when = meta.get("regularMarketPrice"), meta.get("regularMarketTime")
    if not price or not when or not rows:
        return
    day = time.strftime("%Y-%m-%d", time.gmtime(when + offset))
    if day == rows[-1]["date"]:
        rows[-1]["close"] = rounded(price)
    elif day > rows[-1]["date"]:
        rows.append({**rows[-1], "date": day, "close": rounded(price), "volume": 0,
                     "open": None, "high": rounded(meta.get("regularMarketDayHigh")),
                     "low": rounded(meta.get("regularMarketDayLow"))})


def check_daily(symbol: str, rows: list) -> None:
    """Stop the update if Yahoo sent something coarser than daily rows."""
    since = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 60 * 86400))
    recent = sum(row["date"] >= since for row in rows)
    if recent < 25:
        raise RuntimeError(f"{symbol} has only {recent} rows in the last 60 days")


def rounded(value):
    return None if value is None else round(value, 2)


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
            offset = result["meta"].get("gmtoffset", 0)  # date each row in the exchange's time
            index_rows = []
            for i, timestamp in enumerate(timestamps):
                close = quote["close"][i]
                if close is None:
                    continue  # skip days the index did not trade
                index_rows.append({
                    "date": time.strftime("%Y-%m-%d", time.gmtime(timestamp + offset)),
                    "symbol": symbol,
                    "name": index["name"],
                    "region": index["region"],
                    "currency": index["currency"],
                    "open": rounded(quote["open"][i]),
                    "high": rounded(quote["high"][i]),
                    "low": rounded(quote["low"][i]),
                    "close": rounded(close),
                    "volume": quote["volume"][i] if quote["volume"][i] is not None else 0,
                })
            add_latest(index_rows, result["meta"], offset)
            index_rows = thin_history(index_rows)
            check_daily(symbol, index_rows)
        except (RuntimeError, KeyError, IndexError, TypeError) as error:
            print(f"Failed to update {symbol}: {error}")
            failures.append(symbol)
            continue
        rows.extend(index_rows)
        print(f"Updated {symbol} ({index['name']}): {len(index_rows)} rows")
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
