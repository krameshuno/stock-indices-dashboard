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


def market_state(g: pd.DataFrame) -> dict:
    """Bull or bear by the 20% rule: 20% below the run's highest close starts a bear market;
    20% above the bear market's lowest close starts a new bull market."""
    g = g[g["close"] > 0]
    state, peak, trough, since = "bull", g.iloc[0], g.iloc[0], g.iloc[0]["date"]
    for _, r in g.iterrows():
        if state == "bull":
            if r["close"] > peak["close"]:
                peak = r
            if r["close"] <= 0.8 * peak["close"]:
                state, trough, since = "bear", r, r["date"]
        else:
            if r["close"] < trough["close"]:
                trough = r
            if r["close"] >= 1.2 * trough["close"]:
                state, peak, since = "bull", r, r["date"]
    last = g.iloc[-1]
    below = 100 * (last["close"] / peak["close"] - 1)
    bear_line = 0.8 * peak["close"]
    return {"Index": last["name"],
            "Territory": "Bear" if state == "bear" else ("Bull (correction)" if below <= -10 else "Bull"),
            "Since": since.date(), "Latest": last["close"], "Highest close": peak["close"],
            "High date": peak["date"].date(), "Below the high %": below, "Bear line": bear_line,
            "Fall needed to enter bear %": 100 * (1 - bear_line / last["close"]) if state == "bull" else None,
            "Rise needed to return to bull %": (100 * (1.2 * trough["close"] / last["close"] - 1)
                                                if state == "bear" else None)}


def main() -> None:
    st.title("Stock Indices Dashboard")
    st.caption("Major world stock indices, with daily history from the Yahoo Finance chart API.")
    try:
        data = load_data()
    except FileNotFoundError:
        st.error("data/indices.csv is missing. Run `python collect_indices.py` first.")
        return
    today = data["date"].max()
    st.info(f"Data through **{today:%B %d, %Y}** · {data['symbol'].nunique()} indices")
    overview, history, changes, bearbull = st.tabs(["Overview", "History", "Changes", "Bull or bear"])

    with bearbull:
        st.subheader("Bull or bear territory, and how far each index is from a bear market")
        st.caption("A bear market starts when an index closes 20% or more below its highest close of the current "
                   "run; it ends when the index closes 20% or more above its bear-market low. 10% to 20% below the "
                   "high is a correction. Closes before the last five years are month-end values.")
        bb = pd.DataFrame([market_state(g) for _, g in data.groupby("symbol")])
        st.dataframe(bb.style.format({"Latest": "{:,.2f}", "Highest close": "{:,.2f}", "Bear line": "{:,.2f}",
                                      "Below the high %": "{:+.1f}%", "Fall needed to enter bear %": "{:.1f}%",
                                      "Rise needed to return to bull %": "{:+.1f}%"}, na_rep="–"),
                     use_container_width=True, hide_index=True)
        st.bar_chart(bb.set_index("Index")["Below the high %"], horizontal=True)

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
