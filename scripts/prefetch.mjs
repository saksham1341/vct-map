// Fill the HTML cache for one or more seasons (slow: Liquipedia allows one parse per 30 s).
import { LiquipediaClient } from '../src/lp-client.mjs';
import { discover } from '../src/season.mjs';
import fs from 'node:fs';
const client = new LiquipediaClient({ cacheDir: 'cache/html', log: console.log });
for (const season of process.argv.slice(2)) {
  const plan = fs.existsSync(`plans/${season}.json`) ? JSON.parse(fs.readFileSync(`plans/${season}.json`, 'utf8')) : null;
  const g = await discover(client, season, plan);
  const pages = g.events.filter((e) => e.exists && !e.external).flatMap((e) => [[e.page, e.revid], ...e.stagePages.map((s) => [s, null])]);
  const t0 = Date.now();
  console.log(`${season}: ${pages.length} pages to render`);
  for (let i = 0; i < pages.length; i++) {
    await client.html(pages[i][0], { revid: pages[i][1] });
    const done = i + 1, el = (Date.now() - t0) / 1000;
    console.log(`[${season}] ${done}/${pages.length}  elapsed ${Math.round(el)}s  eta ${Math.round(el / done * (pages.length - done))}s  ${pages[i][0]}`);
  }
}
console.log('requests', client.requests);
