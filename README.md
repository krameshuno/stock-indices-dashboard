# Stock Indices Dashboard

A dashboard of the world's major stock indices, as a [web page](https://world-stock-indices.web.app) and a [Streamlit](https://streamlit.io) app. Daily history comes from the Yahoo Finance chart API, and the web page can show live prices from a Cloudflare Worker. Modelled on [econ-dashboard](https://github.com/krameshuno/econ-dashboard), but focused purely on the major stock market indices and their day-to-day changes.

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

**Daily history.** cron-job.org starts a GitHub Actions workflow (`.github/workflows/update_data.yml`) on weekdays at 6:00 PM New York time, after every market has closed, and again at 8:00 PM as a backup. Live prices cover the hours in between. The collector fetches daily rows for every index, stores them in `data/indices.csv`, and commits any changes. The file keeps every trading day of the last five years and one row per month before that. You can also start the workflow from the Actions tab.

**Live prices.** The web page asks the Cloudflare Worker in `worker/` for prices every 10 seconds while it is on screen. The Worker fetches them when asked and keeps each answer in Cloudflare's cache for 10 seconds (5 minutes on weekends), so every visitor shares one answer and the price sources are asked at most about once every 10 seconds per Cloudflare location. Nothing runs on a schedule. The S&P 500 comes from the Public.com API, with Yahoo Finance as the backup. The other indices come from Yahoo Finance, because Public.com does not quote the Dow or the Nasdaq Composite through its API. KV keeps a backup copy, saved at most once every 30 minutes (48 saves a day against the free plan's 1,000), for any index whose source fails. Each page refresh is one Worker request; the free plan allows 100,000 a day for the whole Cloudflare account. The Worker is deployed by `chat_worker.yml` in krameshuno/bsu-enrollment-dashboard, which holds the Cloudflare secrets; start that workflow by hand after changing `worker/`.

**Publishing.** Firebase Hosting serves the web page. The workflow [`firebase_hosting.yml` in krameshuno.github.io](https://github.com/krameshuno/krameshuno.github.io/blob/master/.github/workflows/firebase_hosting.yml), which holds the Firebase key, runs `publish_firebase.py` every 5 minutes. It publishes only when the data or the page has changed, so an update appears within about 5 minutes. The old GitHub Pages address sends visitors to the new one.

## Live price Worker

The Worker needs one KV namespace, bound as `QUOTES` (its id is in `wrangler.jsonc`), and one secret, `PUBLIC_API_SECRET`. Without the secret, it uses Yahoo Finance for every index. Never put the secret in this repository.

```bash
cd worker
npm test                                    # run the tests
npx wrangler deploy
npx wrangler secret put PUBLIC_API_SECRET   # paste the Public.com secret when asked
```

Then set `LIVE_QUOTES_URL` in `config.js` to the Worker address followed by `/quotes`. That address also lists any problems from the last check under `notes`.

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

