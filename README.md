# ALEX IPTV website

## Public website

Official public website: https://alex-iptv-website.onrender.com/.

Public information pages:

- About ALEX IPTV: https://alex-iptv-website.onrender.com/o-nama/
- Contact: https://alex-iptv-website.onrender.com/kontakt/
- IPTV Serbia guide: https://alex-iptv-website.onrender.com/iptv-srbija/

## Production architecture

The project is deployed from the `main` branch of this repository to two separate Render services:

- **`alex-iptv-website`** — Render Static Site serving the public website at https://alex-iptv-website.onrender.com/.
- **`alex-iptv-telegram`** — Render Node.js Web Service serving the Telegram request API, referral-code API and visit-statistics API at https://alex-iptv-telegram.onrender.com/.

Both services use this repository, but they have different Render service configurations. Changes to `index.html`, `catalog.json`, SEO landing pages and static assets are served by the Static Site. Changes to `server.js` and `package.json` are deployed by the Node.js API service.

Both services are configured to auto-deploy commits to `main`.

## Website files

- `index.html` — main ALEX IPTV website and interactive catalogue interface.
- `catalog.json` — catalogue metadata for channel groups, films and series.
- `iptv-srbija/`, `iptv-paketi/`, `tv-kanali/`, `filmovi/`, `serije/` — Serbian crawlable SEO landing pages.
- `hu/` — Hungarian landing pages with reciprocal hreflang links for each matching Serbian page.
- `sitemap.xml` — canonical list of indexable pages.
- `robots.txt` — permits public page crawling and disallows API paths.
- `assets/alex-iptv-hero.png` — separately cacheable homepage hero image.
- `favicon.svg` — ALEX IPTV favicon.

The catalogue contains metadata only. It does not include private playback URLs, usernames or passwords. Some large VOD groups are intentionally capped in the generated catalogue for browser performance; do not interpret the number of displayed entries as a complete count of every source playlist item.

## API service

Runtime: Node.js 20 or newer.

Build command: `npm install`

Start command: `npm start`

Required Render environment variables:

- `DATABASE_URL` — Neon PostgreSQL connection string used by the website visit counter.
- `TELEGRAM_BOT_TOKEN` — Telegram bot token. Keep it only in Render environment variables.
- `TELEGRAM_CHAT_ID` — destination Telegram chat ID.

### Visit statistics

The website calls `GET /api/visit-stats?visitorId=...` on the API service. The counter uses Neon PostgreSQL tables:

- `alex_visit_stats` — lifetime total.
- `alex_daily_visits` — daily aggregate.
- `alex_daily_visitors` — per-day visitor de-duplication.

A browser visitor is counted at most once per Belgrade calendar day. The API removes daily visitor detail older than 400 days. The displayed total is the sum of counted daily browser visits, not a count of verified individual people.

The `/health` route currently confirms that the Node process is responding; it does not verify PostgreSQL connectivity. Database availability must be checked separately.

### Telegram requests

`POST /api/telegram-request` accepts only `test` and `package` request types. It validates the submitted fields and sends the request to the configured Telegram chat.

Package prices currently defined by the API:

- 1 mesec — 1.000 RSD
- 3 meseca — 2.500 RSD
- 6 meseci — 5.000 RSD
- 12 meseci — 10.000 RSD

Submitting a form sends a request for review; it does not automatically activate a subscription.

### Referral codes

`POST /api/referral-code` creates or retrieves a code for a browser key. Current implementation stores referral records in `data/referral-codes.json` under the API service filesystem. This storage is not a persistent database or guaranteed across redeploys/restarts. Do not describe referral-code storage as durable until it is migrated to persistent storage.

### CORS

The API allows browser-origin requests from:

`https://alex-iptv-website.onrender.com`

Do not broaden this origin without a specific requirement.

## SEO maintenance

When editing SEO pages:

1. Keep one descriptive H1 per page.
2. Keep each landing page genuinely distinct; avoid copying the same generic paragraphs between pages.
3. Keep title, meta description, canonical URL and Open Graph metadata aligned.
4. Update `lastmod` in `sitemap.xml` when the corresponding page content changes.
5. Keep the Hungarian pages under `/hu/` with reciprocal `hreflang` links and a sitemap entry for every indexable language version.
6. Do not promise channel or title availability that the current catalogue cannot guarantee.

## Deployment and verification

After a commit to `main`, check both Render services independently:

- Static Site: confirm the latest deploy is `live`, then fetch the homepage, all five SEO pages, `robots.txt` and `sitemap.xml`.
- API service: confirm the latest deploy is `live`, check `/health`, then separately verify Telegram delivery and database connectivity with an approved test. Never submit a real customer request as a test.
