// Hand pages already rendered on this machine (cache/html, from scripts/update.mjs or watch.mjs) to the watcher on the
// live site, so it starts from them instead of fetching every page from Liquipedia again (~30 s each).
//   LIVE_URL=https://vct.sxm.li PUBLISH_TOKEN=... node scripts/seed.mjs
import fs from 'node:fs';
import { readHtml } from '../src/html.mjs';
import { bracketIds } from '../src/watch.mjs';

const live = process.env.LIVE_URL?.replace(/\/$/, '');
if (!live || !process.env.PUBLISH_TOKEN) { console.error('set LIVE_URL and PUBLISH_TOKEN'); process.exit(1); }
const pages = fs.readdirSync('cache/html').map((f) => JSON.parse(fs.readFileSync(`cache/html/${f}`, 'utf8')))
  .map((j) => ({ title: j.title, revid: j.revid, at: j.at, parsed: readHtml(j.html), brackets: [...bracketIds(j.html)] }));
const res = await fetch(`${live}/api/admin/seed`, { method: 'POST', headers: { authorization: `Bearer ${process.env.PUBLISH_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ pages }) });
console.log(res.status, await res.text());
