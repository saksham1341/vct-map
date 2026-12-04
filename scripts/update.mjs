// Regenerate site/data/<season>.json from Liquipedia.
//   node scripts/update.mjs 2025 2027
// Env: LP_USER_AGENT="your-app/1.0 (contact)"  (Liquipedia asks API users to identify themselves)
import fs from 'node:fs';
import { LiquipediaClient } from '../src/lp-client.mjs';
import { discover } from '../src/season.mjs';
import { readHtml } from '../src/html.mjs';
import { assemble } from '../src/assemble.mjs';
import { staleAfter, pagesOf } from '../src/watch.mjs';
import { writeSiteIndex } from '../src/site-index.mjs';

const seasons = [...new Set(process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)))];
if (!seasons.length) { console.error('usage: node scripts/update.mjs <season> [season...]'); process.exit(1); }
const offline = process.argv.includes('--offline'); // re-assemble from cache only (no parse calls)
const client = new LiquipediaClient({ cacheDir: 'cache/html', log: console.log });
const now = Date.now();

const maxAge = (ev) => (offline ? Infinity : staleAfter(ev, now));

fs.mkdirSync('site/data', { recursive: true });
for (const season of seasons) {
  const t0 = Date.now();
  const planFile = `plans/${season}.json`;
  const plan = fs.existsSync(planFile) ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : null;
  const graph = await discover(client, season, plan, console.log);
  const todo = pagesOf(graph);
  const pages = new Map();
  let i = 0;
  const total = todo.size;
  for (const [title, { ev, revid }] of todo) {
    const html = await client.html(title, { revid, maxAgeMs: maxAge(ev) });
    pages.set(title, readHtml(html));
    i++;
    if (i % Math.max(1, Math.round(total / 10)) === 0 || i === total) {
      const el = (Date.now() - t0) / 1000;
      console.log(`[${season}] ${i}/${total} pages  elapsed ${el.toFixed(0)}s  eta ${(el / i * (total - i)).toFixed(0)}s`);
    }
  }
  const data = assemble(graph, pages, { now, sources: plan?.sources || [] });
  fs.writeFileSync(`site/data/${season}.json`, JSON.stringify(data));
  console.log(`[${season}] wrote site/data/${season}.json: ${data.events.length} events, ${data.edges.length} links, ${((Date.now() - t0) / 1000).toFixed(0)}s, requests ${JSON.stringify(client.requests)}`);
}
writeSiteIndex(now);
