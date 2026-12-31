# VCT Season Tree

One zoomable tree per VCT season: every qualifier, Kickoff, league stage / Cup, Masters, points race and Champions,
wired together by real qualification slots, with brackets and standings filled in from Liquipedia.

**Live at [vct.sxm.li](https://vct.sxm.li)**

![Zooming into the 2027 season, then following the 2025 champion's road to the title into the Champions bracket](docs/demo.gif)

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

- one `recentchanges` query lists every edit on the wiki since the last one: every minute while an event is live or an
  edit is being followed up, every 5 minutes otherwise (off-season edits are announcements, nothing urgent);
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

Everything runs on Cloudflare's free plan (`wrangler.jsonc`, `worker/index.js`). One Worker:

- serves the site (`site/`, static assets: free and uncounted);
- serves `GET /api/data/<season>.json` from a Season Durable Object that stores the season event by event, keeps the
  last 100 changes for pages that reconnect, and pushes changes to open pages over hibernating WebSockets
  (`/api/live/<season>`). Data answers are kept in Cloudflare's edge cache for a minute, so most page loads never reach
  the object; a page handed a slightly older version gets the missing changes as soon as its WebSocket connects;
- serves `GET /api/rosters/<season>.json`: each team's current five from Liquipedia's participant cards, with a stable id
  per player (their page name), a `tier` (`vct`, or `qualifier` for teams so far only in a regional qualifier) and
  `colours`, `[main, second]` read from its logo (`src/logo.mjs`; null without a logo). New teams appear once their logo
  has been looked at;
- takes new season data from the watcher on `POST /api/publish/<season>` (secret `PUBLISH_TOKEN`).

The watcher needs its own IP address: Liquipedia answers 429 to requests from Workers, which leave from addresses
Cloudflare shares with everyone, so the in-Worker watcher (LiveWatcher, `WATCH=on`) stays off. It runs on GitHub
Actions instead (`.github/workflows/watch.yml`): every hour a run is scheduled that watches for 5h45m (one at a time; the next
waits queued and starts when the previous ends, so watching is continuous) and sends changed seasons to the Worker; its state is carried between runs in the Actions cache, so nothing is missed in between. Pages a run lacks
(first run, emptied cache) come from the page renders the Worker keeps (`GET /api/admin/pages`) instead of rendering every page
again. Needs the repository secret `PUBLISH_TOKEN`.
GitHub disables scheduled workflows after 60 days without activity in the repository; re-enable it under Actions.
Any machine with its own IP can run it instead: `npm run watch` (reads `LIVE_URL` and `PUBLISH_TOKEN` from
`.live.env`, gitignored).

Steps:

1. `npx wrangler login && npm run deploy` (or import the repository under Workers & Pages in the dashboard).
2. Add the secret `PUBLISH_TOKEN` (`openssl rand -hex 32`): `npx wrangler secret put PUBLISH_TOKEN`.
3. Add the same token as the repository secret `PUBLISH_TOKEN` (`gh secret set PUBLISH_TOKEN`); the watcher workflow
   then runs on its schedule (or start it under Actions → Watch Liquipedia → Run workflow).

Only one watcher may run at a time (Liquipedia's limits are per user). `GET /api/status` shows the in-Worker watcher's
state if it is ever switched on. Locally: `npx wrangler dev` (put `PUBLISH_TOKEN=...` in `.dev.vars`). Without the Worker,
any static server on `site/` works with `site/data` (pages check for new data every minute).
