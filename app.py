"""Streamlit dashboard of the major stock indices and their daily changes."""

from datetime import date
from pathlib import Path

import pandas as pd
import streamlit as st

st.set_page_config(page_title="Stock Indices Dashboard", page_icon="📈", layout="wide")
DATA_FILE = Path(__file__).resolve().parent / "data" / "indices.csv"
RANGES = {"1 month": 30, "6 months": 183, "Year to date": "ytd", "5 years": 1825, "Max": None}


@st.cache_data(ttl=600, show_spinner="Loading index data…")
def load_data() -> pd.DataFrame:
    frame = pd.read_csv(DATA_FILE, parse_dates=["date"])
    return frame.sort_values(["symbol", "date"])


def daily_changes(data: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for _, g in data.groupby("symbol"):
        last, prev = g.iloc[-1], g.iloc[-2] if len(g) > 1 else g.iloc[-1]
        chg = last["close"] - prev["close"]
        rows.append({"symbol": last["symbol"], "name": last["name"],
                     "region": last["region"], "currency": last["currency"],
                     "close": last["close"], "previous close": prev["close"],
                     "change": chg, "change %": 100 * chg / prev["close"] if prev["close"] else 0,
                     "date": last["date"].date()})
    return pd.DataFrame(rows).sort_values("symbol").reset_index(drop=True)


def close_before(g: pd.DataFrame, when) -> float:
    earlier = g[g["date"] <= when]
    return earlier.iloc[-1]["close"] if not earlier.empty else g.iloc[0]["close"]


def main() -> None:
    st.title("Stock Indices Dashboard")
    st.caption("Major world stock indices, updated every morning and night from the Yahoo Finance chart API.")
    try:
        data = load_data()
    except FileNotFoundError:
        st.error("data/indices.csv is missing. Run `python collect_indices.py` first.")
        return
    today = data["date"].max()
    st.info(f"Data through **{today:%B %d, %Y}** · {data['symbol'].nunique()} indices")
    overview, history, changes = st.tabs(["Overview", "History", "Changes"])

    with overview:
        st.subheader("Latest values and daily change")
        table = daily_changes(data)
        cols = st.columns(len(table))
        for col, (_, row) in zip(cols, table.iterrows()):
            col.metric(row["name"], f"{row['close']:,.2f}", f"{row['change %']:+.2f}%")
            col.caption(f"{row['region']} · {row['date']}")
        st.dataframe(table.style.format(
            {"close": "{:,.2f}", "previous close": "{:,.2f}", "change": "{:+,.2f}", "change %": "{:+.2f}%"}),
            use_container_width=True, hide_index=True)

    with history:
        st.subheader("Historical performance")
        left, right = st.columns([2, 3])
        names = sorted(data["name"].unique())
        picked = left.multiselect("Indices to plot", names, default=names[:1])
        rng = right.selectbox("Time range", list(RANGES))
        plot = data[data["name"].isin(picked)]
        if rng == "Year to date":
            plot = plot[plot["date"].dt.year == date.today().year]
        elif RANGES[rng] is not None:
            plot = plot[plot["date"] >= today - pd.Timedelta(days=RANGES[rng])]
        if plot.empty:
            st.warning("No data for this selection.")
        else:
            st.line_chart(plot.pivot(index="date", columns="name", values="close"))

    with changes:
        st.subheader("Change over time")
        table = daily_changes(data)
        look = st.selectbox("Compare the latest close with:", [
            "Previous trading day (1D)", "One week ago (1W)", "One month ago (1M)",
            "Year to date", "One year ago (1Y)"])
        rows = []
        for _, row in table.iterrows():
            g = data[data["symbol"] == row["symbol"]]
            if look.startswith("Previous"):
                base = g.iloc[-2]["close"] if len(g) > 1 else row["close"]
            elif look.startswith("One week"):
                base = close_before(g, today - pd.Timedelta(days=7))
            elif look.startswith("One month"):
                base = close_before(g, today - pd.Timedelta(days=30))
            elif look.startswith("Year"):
                ytd = g[g["date"].dt.year == today.year]
                base = ytd.iloc[0]["close"] if not ytd.empty else row["close"]
            else:
                base = close_before(g, today - pd.Timedelta(days=365))
            rows.append({"name": row["name"], "region": row["region"],
                         "close": row["close"], "base": base,
                         "change %": 100 * (row["close"] - base) / base if base else 0})
        result = pd.DataFrame(rows).sort_values("change %", ascending=False)
        st.dataframe(result.style.format(
            {"close": "{:,.2f}", "base": "{:,.2f}", "change %": "{:+.2f}%"}),
            use_container_width=True, hide_index=True)
        st.bar_chart(result.set_index("name")["change %"])
        st.subheader("Biggest daily moves (last 30 days)")
        recent = data[data["date"] >= today - pd.Timedelta(days=30)].copy()
        recent["daily %"] = recent.groupby("symbol")["close"].pct_change() * 100
        recent = recent.dropna(subset=["daily %"])
        if not recent.empty:
            big = pd.concat([recent.nlargest(10, "daily %"), recent.nsmallest(10, "daily %")])
            big = big.sort_values("daily %")
            st.dataframe(big[["date", "name", "close", "daily %"]]
                         .assign(date=lambda f: f["date"].dt.date)
                         .style.format({"close": "{:,.2f}", "daily %": "{:+.2f}%"}),
                         use_container_width=True, hide_index=True)


if __name__ == "__main__":
    main()
