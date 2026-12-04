// Regenerate site/data/<season>.json from Liquipedia.
//   node scripts/update.mjs 2025 2027
// Env: LP_USER_AGENT="your-app/1.0 (contact)"  (Liquipedia asks API users to identify themselves)
import fs from 'node:fs';
import { LiquipediaClient } from '../src/lp-client.mjs';
import { discover } from '../src/season.mjs';
import { readHtml } from '../src/html.mjs';
import { assemble } from '../src/assemble.mjs';

const seasons = [...new Set(process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)))];
if (!seasons.length) { console.error('usage: node scripts/update.mjs <season> [season...]'); process.exit(1); }
const offline = process.argv.includes('--offline'); // re-assemble from cache only (no parse calls)
const client = new LiquipediaClient({ cacheDir: 'cache/html', log: console.log });
const now = Date.now();
const H = 36e5;

// how stale a cached render may get: live events refresh often, finished ones only on a new revision
function maxAge(ev) {
  const s = ev.sdate ? Date.parse(ev.sdate) : null, e = ev.edate ? Date.parse(ev.edate) : null;
  if (offline) return Infinity;
  if (s && e && now >= s - 24 * H && now <= e + 72 * H) return 0.5 * H;
  if (s && now < s && s - now < 30 * 24 * H) return 6 * H;
  return Infinity;
}

fs.mkdirSync('site/data', { recursive: true });
for (const season of seasons) {
  const t0 = Date.now();
  const planFile = `plans/${season}.json`;
  const plan = fs.existsSync(planFile) ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : null;
  const graph = await discover(client, season, plan, console.log);
  const todo = graph.events.filter((e) => e.exists && !e.external);
  const pages = new Map();
  let i = 0;
  const total = todo.reduce((n, e) => n + 1 + e.stagePages.length, 0);
  for (const ev of todo) {
    for (const [title, revid] of [[ev.page, ev.revid], ...ev.stagePages.map((s) => [s, null])]) {
      const html = await client.html(title, { revid, maxAgeMs: maxAge(ev) });
      pages.set(title, readHtml(html));
      i++;
      if (i % Math.max(1, Math.round(total / 10)) === 0 || i === total) {
        const el = (Date.now() - t0) / 1000;
        console.log(`[${season}] ${i}/${total} pages  elapsed ${el.toFixed(0)}s  eta ${(el / i * (total - i)).toFixed(0)}s`);
      }
    }
  }
  const data = assemble(graph, pages, { now, sources: plan?.sources || [] });
  fs.writeFileSync(`site/data/${season}.json`, JSON.stringify(data));
  console.log(`[${season}] wrote site/data/${season}.json: ${data.events.length} events, ${data.edges.length} links, ${((Date.now() - t0) / 1000).toFixed(0)}s, requests ${JSON.stringify(client.requests)}`);
}
const all = fs.readdirSync('site/data').filter((f) => /^\d{4}\.json$/.test(f)).map((f) => Number(f.slice(0, 4))).sort();
fs.writeFileSync('site/data/index.json', JSON.stringify({ seasons: all, generated: new Date(now).toISOString() }));
// let the page start fetching the newest season before it has read the index (index.html's boot script)
const html = fs.readFileSync('site/index.html', 'utf8');
const stamped = html.replace(/data-latest="\d*"/, `data-latest="${Math.max(...all)}"`);
if (stamped !== html) fs.writeFileSync('site/index.html', stamped);
