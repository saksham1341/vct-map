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

## Liquipedia API etiquette

`src/lp-client.mjs` follows Liquipedia's API rules: gzip, ≤1 request / 2 s, `action=parse` ≤1 / 30 s, backoff on 429.
Set `LP_USER_AGENT="your-app/1.0 (your contact)"` so Liquipedia can reach you. Rendered pages are cached in
`cache/html` and only re-fetched when the page revision changes, or every 30 min while an event is live (results can
land on match pages without a new revision of the event page). A cold run takes ~50 min (parse limit); warm runs a few.

Data is CC-BY-SA 3.0 from Liquipedia; the site credits it.

## Deploying

`.github/workflows/update.yml` runs the update every 2 hours on GitHub Actions (cache persisted between runs),
commits changed data and publishes `site/` to GitHub Pages.
