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

`scripts/watch.mjs` keeps the data current as fast as Liquipedia's API rules allow:

- once a minute, one `recentchanges` query lists every edit on the wiki since the last one;
- a result is entered on a match page (`Match:ID_<bracket>_R01-M001`): the event or stage page showing that bracket
  renders again; an edit to an event/stage page, or a new page under a season, reads that season's graph again;
- an edited page renders again 5 and 15 min later — map scores and agents are filled in from Riot's data when the
  page renders, often a little after the result is saved; other pages of live events refresh every 30 min as a safety
  net (Liquipedia asks not to re-request unchanged data);
- when a season's data changes it is written and `--publish` runs (at most once a minute).

So a result reaches the site about a minute or two after it is saved on Liquipedia, plus 30 s per page that changed.

## Liquipedia API etiquette

`src/lp-client.mjs` follows Liquipedia's [API terms](https://liquipedia.net/api-terms-of-use): one IP, gzip, ≤1 request
/ 2 s, `action=parse` ≤1 / 30 s, backoff on 429. Set `LP_USER_AGENT="your-app/1.0 (your contact)"` so Liquipedia can
reach you. Rendered pages are cached in `cache/html`. A cold build (`scripts/update.mjs`) takes ~50 min (parse limit).

Data is CC-BY-SA 3.0 from Liquipedia; the site credits it.

## Deploying

- `.github/workflows/watch.yml` runs the watcher on GitHub Actions, one run at a time for ~5h40m each, queued hourly so
  they follow each other. Each publish replaces the single commit on the `data` branch (no history pile-up) and starts
  `.github/workflows/deploy.yml`, which publishes `site/` from `main` with that data to GitHub Pages.
- Use a public repository: Actions minutes are free for public repositories, and a watcher runs around the clock.
