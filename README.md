# VCT Season Tree

One zoomable tree per VCT season: every qualifier, Kickoff, league stage / Cup, Masters, points race and Champions,
wired together by real qualification slots, with brackets and standings filled in from Liquipedia.

```
node scripts/update.mjs 2025 2027   # rebuild site/data/<season>.json from Liquipedia
npx serve site                      # or any static server; open http://localhost:3000/#2027
npm test                            # unit tests (fixtures, ~1 s)
```

## How it stays up to date

Nothing about a season's shape is hard-coded. `scripts/update.mjs`:

1. lists every Liquipedia page under `VCT/<season>` and reads its wikitext (50 pages per request);
2. builds the tree from Liquipedia's own qualification links — participant cards say where each team came from
   (`qualification={{Qualification|page=…|placement=N}}` or `qualifier=[[page]] (#N)`), prize pools say which places
   qualify where (`qualifiesN=` + `qualifiedN=true`) — and keeps only what feeds the season final;
3. renders each page (`action=parse`) and reads brackets as trees (each match lists the matches that feed it, as
   Liquipedia nests them), standings tables, prize-pool placements and points tables;
4. writes `site/data/<season>.json`.

So when Liquipedia publishes a format, a bracket, a result or a new qualifier page, the next run picks it up.

`plans/<season>.json` only covers events Riot has announced but Liquipedia has no page for yet (e.g. 2027 Cups,
Masters València, Champions Austin). They are drawn dashed; once the page exists, Liquipedia's data wins. Formats that
aren't published are drawn from `src/projections.mjs` and marked PROJECTED.

## Staying live

The watcher (`src/pipeline.mjs`) keeps the data current as fast as Liquipedia's API rules allow:

- once a minute, one `recentchanges` query lists every edit on the wiki since the last one;
- a result is entered on a match page (`Match:ID_<bracket>_R01-M001`): the event or stage page showing that bracket
  renders again; an edit to an event/stage page, or a new page under a season, reads that season's structure again;
- an edited page renders again 5 and 15 min later — map scores and agents are filled in from Riot's data when the
  page renders, often a little after the result is saved; other pages of live events refresh every 30 min as a safety
  net (Liquipedia asks not to re-request unchanged data);
- a season that changed is sent to the live site, which pushes just the changed events to every open page over a
  WebSocket (`site/patch.js`). A page that was offline catches up on reconnect.

So a result reaches readers about a minute or two after it is saved on Liquipedia, plus 30 s per page that changed.

## Liquipedia API etiquette

`src/lp-client.mjs` follows Liquipedia's [API terms](https://liquipedia.net/api-terms-of-use): one IP, gzip, ≤1 request
/ 2 s, `action=parse` ≤1 / 30 s, backoff on 429. Set `LP_USER_AGENT="your-app/1.0 (your contact)"` so Liquipedia can
reach you. Rendered pages are cached in `cache/html`. A cold build (`scripts/update.mjs`) takes ~50 min (parse limit).

Data is CC-BY-SA 3.0 from Liquipedia; the site credits it.

## Deploying

- **Cloudflare** (`wrangler.jsonc`, `worker/index.js`): one Worker serves the site (`site/` as static assets) and the
  data: `GET /api/data/<season>.json`, the WebSocket `/api/live/<season>`, and `POST /api/publish/<season>` for the
  watcher (secret `PUBLISH_TOKEN`). Each season lives in a Durable Object that stores it event by event, keeps the
  last 100 changes for pages that reconnect, and pushes changes to open pages. Free plan: SQLite-backed objects,
  hibernating WebSockets. Deploy: `npx wrangler deploy` (or connect the repository in Cloudflare's dashboard).
- **GitHub Actions** (`.github/workflows/watch.yml`) runs the watcher, one run at a time for ~5h40m each, queued hourly
  so they follow each other, and sends changes to the Worker (`LIVE_URL`, `PUBLISH_TOKEN`). Free on a public
  repository, and one IP per run, as Liquipedia asks.
- The watcher can also run inside the Worker (`WATCH=on`: one step per alarm). It is off: requests from a Worker leave
  from Cloudflare's shared addresses rather than one IP, and the largest pages need ~85 MB to parse (limit 128 MB).
- Locally: `npx wrangler dev` (put `PUBLISH_TOKEN=...` in `.dev.vars`), then
  `LIVE_URL=http://localhost:8787 PUBLISH_TOKEN=... node scripts/watch.mjs`. Without the Worker, any static server on
  `site/` works with `site/data` (pages check for new data every minute).
