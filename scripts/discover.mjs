// Print the discovered season graph (wikitext only, a few seconds).
import { LiquipediaClient } from '../src/lp-client.mjs';
import { discover } from '../src/season.mjs';
import fs from 'node:fs';
const season = process.argv[2] || '2025';
const plan = fs.existsSync(`plans/${season}.json`) ? JSON.parse(fs.readFileSync(`plans/${season}.json`, 'utf8')) : null;
const client = new LiquipediaClient({ cacheDir: 'cache', log: console.log });
const g = await discover(client, season, plan, console.log);
for (const e of g.events) console.log(`${e.kind.padEnd(10)} ${String(e.region).padEnd(9)} ${e.sdate || '?'}  ${e.id}  entrants=${e.entrants.length} stages=${e.stagePages.length}${e.external ? ' EXTERNAL' : ''}${e.planned ? ' PLANNED' : ''}`);
console.log('edges', g.edges.length, Object.entries(g.edges.reduce((a, e) => (a[e.kind] = (a[e.kind] || 0) + 1, a), {})));
fs.writeFileSync(`cache/graph-${season}.json`, JSON.stringify(g, null, 1));
