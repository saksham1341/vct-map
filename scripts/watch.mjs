// Run the watcher (src/pipeline.mjs) as a Node process: writes site/data/<season>.json when a season changes, and with
// LIVE_URL + PUBLISH_TOKEN set also sends it to the live site (worker/index.js), which pushes it to open pages.
//   node scripts/watch.mjs [--for 30m]
// On Cloudflare the same watcher runs inside the Worker (WATCH=on); this is for local use or another host.
// Env: LP_USER_AGENT (Liquipedia asks API users to identify themselves);
//      ROSTERS_HOOK: an address to POST to when rosters changed;
//      SIGNED_ROSTERS=on: rosters are who is signed to a team, otherwise the event's list.
import fs from 'node:fs';
import { LiquipediaClient } from '../src/lp-client.mjs';
import { readHtml } from '../src/html.mjs';
import { Watcher } from '../src/pipeline.mjs';
import { bracketIds } from '../src/watch.mjs';
import { teller } from '../src/tell.mjs';
import { writeSiteIndex } from '../src/site-index.mjs';

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const dur = (s) => { const m = String(s || '').match(/^(\d+)([smh])$/); return m ? Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5 }[m[2]] : Infinity; };
const endAt = Date.now() + dur(arg('--for'));
const stamp = () => new Date().toISOString().slice(11, 19);
const log = (m) => console.log(stamp(), m);

const seasonsOf = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => f.match(re)?.[1]).filter(Boolean) : []);
const seasons = [...new Set([...seasonsOf('plans', /^(\d{4})\.json$/), ...seasonsOf('site/data', /^(\d{4})\.json$/)])].sort().slice(-1); // only the latest: older ones are over (scripts/update.mjs reads one again by hand)
const plans = Object.fromEntries(seasonsOf('plans', /^(\d{4})\.json$/).map((s) => [s, JSON.parse(fs.readFileSync(`plans/${s}.json`, 'utf8'))]));

// the store: one JSON file per key
const DIR = 'cache/store';
fs.mkdirSync(DIR, { recursive: true });
const file = (k) => `${DIR}/${k.replace(/[^A-Za-z0-9]+/g, '_')}.json`;
const store = {
  get: (k) => (fs.existsSync(file(k)) ? JSON.parse(fs.readFileSync(file(k), 'utf8')) : undefined),
  put: (k, v) => fs.writeFileSync(file(k), JSON.stringify(v)),
};
// first run: renders already in cache/html (from scripts/update.mjs) become stored pages instead of rendering again
for (const f of fs.existsSync('cache/html') ? fs.readdirSync('cache/html') : []) {
  const j = JSON.parse(fs.readFileSync(`cache/html/${f}`, 'utf8'));
  if (store.get(`page:${j.title}`)) continue;
  store.put(`page:${j.title}`, { revid: j.revid, at: j.at, parsed: readHtml(j.html), brackets: [...bracketIds(j.html)] });
}

const client = new LiquipediaClient({ log: () => {} });
const watcher = new Watcher({ client, store, seasons, plans, log, signed: process.env.SIGNED_ROSTERS === 'on' });
const live = process.env.LIVE_URL && process.env.PUBLISH_TOKEN ? process.env.LIVE_URL.replace(/\/$/, '') : null;

const tell = teller(live && process.env.ROSTERS_HOOK, { log });
async function send(season, data) {
  if (!live) return;
  const res = await fetch(`${live}/api/publish/${season}`, { method: 'POST', headers: { authorization: `Bearer ${process.env.PUBLISH_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  log(`published ${season}: ${res.status} ${await res.text()}`);
  if (res.ok) tell(season, { rosters: data.rosters, matches: data.matches }); // not waited for
}

// pages this store lacks (a fresh machine, an emptied or partial cache): take the renders the live site keeps instead
// of rendering them again at one per 30 s; only pages edited since then render
if (live) {
  const res = await fetch(`${live}/api/admin/pages`, { headers: { authorization: `Bearer ${process.env.PUBLISH_TOKEN}` } }).catch((e) => ({ ok: false, status: e.message }));
  if (res.ok) {
    let added = 0;
    for (const p of await res.json()) if (!store.get(`page:${p.title}`)) { const { title, ...v } = p; store.put(`page:${title}`, v); added++; }
    if (added) log(`took ${added} page renders from the live site`);
  } else log(`couldn't take page renders from the live site (${res.status}); rendering them`);
}

// a season the live site doesn't have yet (e.g. a fresh deployment) is sent as soon as it is put together
if (live) for (const s of seasons) {
  const r = await fetch(`${live}/api/data/${s}.json`, { method: 'HEAD' }).catch(() => null);
  if (r?.status === 404) store.put(`sig:${s}`, null);
}
log(`watching ${seasons.join(', ')}${live ? `, publishing to ${live}` : ''}`);
while (Date.now() < endAt) {
  let wait;
  try {
    const r = await watcher.step();
    wait = r.wait;
    const changed = await watcher.changed();
    for (const { season, data } of changed) {
      fs.writeFileSync(`site/data/${season}.json`, JSON.stringify(data));
      log(`data changed: ${season}`);
      await send(season, data);
    }
    if (changed.length) writeSiteIndex();
  } catch (e) { log(`error: ${e.message}; retrying in a minute`); wait = 60e3; }
  await new Promise((r) => setTimeout(r, Math.max(500, Math.min(wait, endAt - Date.now()))));
}
log('done');
