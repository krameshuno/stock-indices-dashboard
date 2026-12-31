"""Optional NRP-managed Milvus vector database sync for World Stock Indices data.

Note: stock-indices-dashboard publishes static files + data/indices.csv to Firebase Hosting
(not Firestore). This script mirrors index summaries, trailing returns, and recent annual
performance into an NRP-managed Milvus collection.

Environment variables (GitHub Secrets or local .env):
    MILVUS_URI         optional, default: https://milvus.nrp-nautilus.io:50051
    MILVUS_USER        NRP Milvus username (required to sync)
    MILVUS_PASSWORD    NRP Milvus password (required to sync; generate in NRP portal)
    MILVUS_DB          optional, Milvus database name (group dashes -> underscores)
    MILVUS_COLLECTION  optional, default: stock_indices
    NRP_API_KEY        NRP LLM API key for /embeddings (required to sync)
    NRP_BASE_URL       optional, default: https://ellm.nrp-nautilus.io/v1
    NRP_EMBED_MODEL    optional; auto-discovers an embedding model from /models if unset

Without MILVUS_USER, MILVUS_PASSWORD, and NRP_API_KEY, exits 0 cleanly.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import os
import sys
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests

ROOT = Path(__file__).resolve().parent
CSV_PATH = ROOT / "data" / "indices.csv"

DEFAULT_MILVUS_URI = "https://milvus.nrp-nautilus.io:50051"
DEFAULT_COLLECTION = "stock_indices"
DEFAULT_NRP_BASE = "https://ellm.nrp-nautilus.io/v1"
BATCH_SIZE = 32


def _doc_id(prefix: str, *parts: str) -> str:
    raw = "|".join([prefix, *parts])
    return f"{prefix}_{hashlib.sha1(raw.encode('utf-8')).hexdigest()[:16]}"


def _pct(new_val: float, old_val: float) -> str:
    if old_val is None or old_val <= 0:
        return "n/a"
    return f"{((new_val / old_val) - 1.0) * 100.0:+.2f}%"


def _pct_since(closes: list[tuple[str, float]], days_back: int) -> str:
    last_d = date.fromisoformat(closes[-1][0][:10])
    target = (last_d - timedelta(days=days_back)).isoformat()
    earlier = [c for d, c in closes if d[:10] <= target]
    if not earlier:
        return "n/a"
    return _pct(closes[-1][1], earlier[-1])


def build_records() -> list[dict[str, Any]]:
    if not CSV_PATH.exists():
        return []
    by_sym: dict[str, list[dict[str, str]]] = defaultdict(list)
    with CSV_PATH.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            sym = (row.get("symbol") or "").strip()
            if sym and row.get("close"):
                by_sym[sym].append(row)

    records: list[dict[str, Any]] = []
    overview_lines: list[str] = []
    latest_overall = ""

    for sym in sorted(by_sym):
        rows = sorted(by_sym[sym], key=lambda r: r["date"])
        closes = [(r["date"], float(r["close"])) for r in rows]
        name = rows[-1].get("name", sym)
        region = rows[-1].get("region", "")
        currency = rows[-1].get("currency", "")
        last_date, last_close = closes[-1]
        first_date, first_close = closes[0]
        if last_date > latest_overall:
            latest_overall = last_date

        r1m = _pct_since(closes, 30)
        r1y = _pct_since(closes, 365)
        r5y = _pct_since(closes, 365 * 5)
        r_all = _pct(last_close, first_close)
        hi = max(c for _, c in closes)
        lo = min(c for _, c in closes)

        text = (
            f"World stock index: {sym} ({name}) | Region: {region} | Currency: {currency}. "
            f"Data range: {first_date} to {last_date} ({len(rows)} data points). "
            f"Latest close ({last_date}): {last_close:,.2f}. "
            f"Returns: 1-month {r1m}, 1-year {r1y}, 5-year {r5y}, all-time {r_all}. "
            f"All-time range: low {lo:,.2f} to high {hi:,.2f}."
        )
        records.append({
            "id": _doc_id("idx", sym),
            "kind": "index_summary",
            "symbol": sym[:24],
            "region": region[:64],
            "as_of": last_date[:40],
            "text": text,
        })
        overview_lines.append(f"- {sym} ({name}, {region}): {last_close:,.2f} {currency} ({last_date}), 1Y {r1y}, 5Y {r5y}")

        # Recent 5 calendar years annual summary
        by_year: dict[str, list[tuple[str, float]]] = defaultdict(list)
        for d, c in closes:
            by_year[d[:4]].append((d, c))
        recent_years = sorted(by_year.keys())[-6:]
        yr_lines = [f"{sym} ({name}) recent annual closes:"]
        for yr in recent_years:
            yd_start, yc_start = by_year[yr][0]
            yd_end, yc_end = by_year[yr][-1]
            yr_lines.append(f"- {yr}: {yc_start:,.2f} ({yd_start}) -> {yc_end:,.2f} ({yd_end}), change {_pct(yc_end, yc_start)}")
        records.append({
            "id": _doc_id("idx_yr", sym),
            "kind": "index_annual",
            "symbol": sym[:24],
            "region": region[:64],
            "as_of": last_date[:40],
            "text": "\n".join(yr_lines),
        })

    if overview_lines:
        records.insert(0, {
            "id": _doc_id("overview", "all"),
            "kind": "market_snapshot",
            "symbol": "ALL",
            "region": "GLOBAL",
            "as_of": latest_overall[:40],
            "text": f"World Stock Indices overview (through {latest_overall}, {len(by_sym)} indices):\n" + "\n".join(overview_lines),
        })

    return records


def _discover_embed_model(base_url: str, api_key: str) -> str:
    configured = os.environ.get("NRP_EMBED_MODEL", "").strip()
    if configured:
        return configured
    resp = requests.get(f"{base_url.rstrip('/')}/models", headers={"Authorization": f"Bearer {api_key}"}, timeout=20)
    resp.raise_for_status()
    ids = [m.get("id", "") for m in resp.json().get("data", []) if m.get("id")]
    cands = [m for m in ids if any(k in m.lower() for k in ("embed", "bge", "nomic"))]
    if not cands:
        raise RuntimeError("No embedding model found on NRP /models; set NRP_EMBED_MODEL.")
    cands.sort(key=lambda m: (0 if "qwen" in m.lower() else 1, len(m)))
    return cands[0]


def _embed_batch(base_url: str, api_key: str, model: str, texts: list[str]) -> list[list[float]]:
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    last_err: Exception | None = None
    for attempt in range(1, 4):
        try:
            resp = requests.post(
                f"{base_url.rstrip('/')}/embeddings",
                headers=headers,
                json={"model": model, "input": texts},
                timeout=45,
            )
            resp.raise_for_status()
            data = sorted(resp.json()["data"], key=lambda d: d["index"])
            return [d["embedding"] for d in data]
        except Exception as exc:
            last_err = exc
            if attempt < 3:
                time.sleep(attempt * 2)
    raise RuntimeError(f"NRP embedding failed after 3 attempts: {last_err}") from last_err


def _ensure_collection(client: Any, collection: str, dim: int) -> None:
    if client.has_collection(collection):
        return
    from pymilvus import DataType

    schema = client.create_schema(auto_id=False, enable_dynamic_field=True)
    schema.add_field(field_name="id", datatype=DataType.VARCHAR, is_primary=True, max_length=128)
    schema.add_field(field_name="vector", datatype=DataType.FLOAT_VECTOR, dim=dim)
    schema.add_field(field_name="kind", datatype=DataType.VARCHAR, max_length=48)
    schema.add_field(field_name="symbol", datatype=DataType.VARCHAR, max_length=24)
    schema.add_field(field_name="region", datatype=DataType.VARCHAR, max_length=64)
    schema.add_field(field_name="as_of", datatype=DataType.VARCHAR, max_length=40)
    schema.add_field(field_name="text", datatype=DataType.VARCHAR, max_length=8192)
    idx = client.prepare_index_params()
    idx.add_index(field_name="vector", index_type="AUTOINDEX", metric_type="COSINE")
    client.create_collection(collection_name=collection, schema=schema, index_params=idx)
    print(f"Created Milvus collection '{collection}' (dim={dim}, metric=COSINE).")


def sync(dry_run: bool = False, limit: int | None = None) -> int:
    records = build_records()
    if limit is not None and limit >= 0:
        records = records[:limit]
    print(f"Prepared {len(records)} stock index records for Milvus: {dict(Counter(r['kind'] for r in records))}")
    if dry_run:
        for sample in records[:2]:
            print(f"  [sample {sample['kind']} | {sample['symbol']} | {sample['id']}] {sample['text'][:220]}")
        print("Dry run complete; no network calls made.")
        return 0

    user = os.environ.get("MILVUS_USER", "").strip()
    password = os.environ.get("MILVUS_PASSWORD", "").strip()
    api_key = os.environ.get("NRP_API_KEY", "").strip()
    if not (user and password and api_key):
        missing = [k for k, v in [("MILVUS_USER", user), ("MILVUS_PASSWORD", password), ("NRP_API_KEY", api_key)] if not v]
        print(f"NRP Milvus sync skipped (missing secret(s): {', '.join(missing)}); CSV/Hosting storage remains active.")
        return 0

    uri = os.environ.get("MILVUS_URI", "").strip() or DEFAULT_MILVUS_URI
    db_name = os.environ.get("MILVUS_DB", "").strip()
    collection = os.environ.get("MILVUS_COLLECTION", "").strip() or DEFAULT_COLLECTION
    base_url = os.environ.get("NRP_BASE_URL", "").strip() or DEFAULT_NRP_BASE
    model = _discover_embed_model(base_url, api_key)

    from pymilvus import MilvusClient

    kwargs: dict[str, Any] = {"uri": uri, "token": f"{user}:{password}"}
    if db_name:
        kwargs["db_name"] = db_name
    client = MilvusClient(**kwargs)

    upserted = 0
    ensured = False
    for start in range(0, len(records), BATCH_SIZE):
        batch = records[start : start + BATCH_SIZE]
        vecs = _embed_batch(base_url, api_key, model, [r["text"] for r in batch])
        if not ensured:
            _ensure_collection(client, collection, len(vecs[0]))
            ensured = True
        client.upsert(collection_name=collection, data=[{**rec, "vector": vec} for rec, vec in zip(batch, vecs)])
        upserted += len(batch)
    print(f"Synced {upserted} records to NRP Milvus collection '{collection}'{f' (db={db_name})' if db_name else ''}.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync World Stock Indices data to NRP-managed Milvus.")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--limit", type=int, default=None)
    args = parser.parse_args()
    return sync(dry_run=args.dry_run, limit=args.limit)


if __name__ == "__main__":
    sys.exit(main())
