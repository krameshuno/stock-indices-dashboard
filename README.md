# Stock Indices Dashboard

A [Streamlit](https://streamlit.io) dashboard of the world's major stock indices, updated automatically twice a day (morning and night) from the Yahoo Finance chart API. Modelled on [econ-dashboard](https://github.com/krameshuno/econ-dashboard), but focused purely on the major stock market indices and their day-to-day changes.

## What it shows

- **Overview tab** — the latest close, the daily change (points and percent), and a one-day sparkline for every index.
- **History tab** — interactive historical charts for each index with selectable time ranges (1 month, 6 months, year to date, 5 years, max).
- **Changes tab** — daily, weekly, monthly, and year-to-date percentage changes, plus a table of the biggest daily moves in the recent window.

## Indices tracked

| Index | Symbol (Yahoo Finance) | Region |
|---|---|---|
| S&P 500 | ^GSPC | United States |
| Dow Jones Industrial Average | ^DJI | United States |
| Nasdaq Composite | ^IXIC | United States |
| EURO STOXX 50 | ^STOXX50E | Europe |
| FTSE 100 | ^FTSE | United Kingdom |
| DAX | ^GDAXI | Germany |
| Nikkei 225 | ^N225 | Japan |
| Hang Seng | ^HSI | Hong Kong |

## Update schedule

A GitHub Actions workflow (`.github/workflows/update_data.yml`) runs every day:

- **Morning** — 8:00 a.m. New York time, to capture the U.S. close and the overnight Asian session.
- **Night** — 9:00 p.m. New York time, after the U.S. market close, to capture the day's final values.

The collector fetches the full daily history for every index from the Yahoo Finance chart API, stores it in `data/indices.csv`, and commits any changes back to this repository. If the data changed, the commit triggers a redeploy of the dashboard (for example on Streamlit Community Cloud). The workflow can also be started manually from the Actions tab.

## Running locally

```bash
pip install -r requirements.txt
python collect_indices.py     # fetch the latest data into data/
streamlit run app.py          # open the dashboard
```

## Deploying

1. Push this repository to GitHub.
2. In [Streamlit Community Cloud](https://share.streamlit.io), create a new app pointing to this repository, main branch, and `app.py`.
3. Streamlit redeploys automatically whenever the scheduled workflow commits new data.

