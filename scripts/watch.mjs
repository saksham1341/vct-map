// Keep site/data current, as fast as Liquipedia's API rules allow.
//   node scripts/watch.mjs [--for 345m] [--publish "<shell command>"]
// Seasons: every plans/<season>.json and site/data/<season>.json. Env: LP_USER_AGENT (see README).
//
// Each minute one recent-changes query lists every edit on the wiki since the last one. A result entered on a match
// page re-renders the page showing that bracket; an edit to an event/stage page (or a new page under a season) reads
// that season's graph again. An edited page renders again FOLLOW_UPS later too: map scores and agents are filled in
// from Riot's data when the page renders, often a little after the result is saved, without another edit. Other
// pages of live events refresh every 30 min as a safety net (Liquipedia asks not to re-request unchanged data).
// Renders are one per 30 s (Liquipedia's limit). When a season's data changes it is written and --publish runs
// (at most once a minute).
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { LiquipediaClient } from '../src/lp-client.mjs';
import { discover } from '../src/season.mjs';
import { readHtml } from '../src/html.mjs';
import { assemble } from '../src/assemble.mjs';
import { bracketIds, planChanges, staleAfter, isLive, sameData, pagesOf } from '../src/watch.mjs';
import { writeSiteIndex } from '../src/site-index.mjs';

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const dur = (s) => { const m = String(s || '').match(/^(\d+)([smh])$/); return m ? Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5 }[m[2]] : Infinity; };
const endAt = Date.now() + dur(arg('--for'));
const publishCmd = arg('--publish');
const POLL = 60e3, FOLLOW_UPS = [5 * 6e4, 15 * 6e4], PUBLISH_GAP = 60e3, REDISCOVER_EVERY = 6 * 36e5;
const STATE = 'cache/watch.json';

const stamp = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(stamp(), ...a);
const client = new LiquipediaClient({ cacheDir: 'cache/html', log: (m) => log(m.trim()) });
const seasonsOf = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => f.match(re)?.[1]).filter(Boolean) : []);
const seasons = [...new Set([...seasonsOf('plans', /^(\d{4})\.json$/), ...seasonsOf('site/data', /^(\d{4})\.json$/)])].sort();

const st = new Map(); // season -> { graph, plan, discoveredAt, dirty }
const pages = new Map(); // title -> { season, ev, revid, parsed, at }
const bracketPage = new Map(), pageSeason = new Map();
const queue = new Set(); // titles edited since their last render
const followUps = new Map(); // title -> times it should render again after an edit

async function render(title, opts, why) {
  const before = client.requests.parse;
  const { html, at } = await client.render(title, opts);
  if (client.requests.parse > before) log(`  (${why})`);
  for (const id of bracketIds(html)) bracketPage.set(id, title);
  const p = pages.get(title);
  p.parsed = readHtml(html); p.at = at;
  st.get(p.season).dirty = true;
}

async function load(season) {
  const planFile = `plans/${season}.json`;
  const plan = fs.existsSync(planFile) ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : null;
  const graph = await discover(client, season, plan, (m) => log(`[${season}] ${m}`));
  st.set(season, { graph, plan, discoveredAt: Date.now(), dirty: true });
  for (const [t, p] of pages) if (p.season === season) { pages.delete(t); pageSeason.delete(t); }
  for (const [title, { ev, revid }] of pagesOf(graph)) {
    pages.set(title, { season, ev, revid, parsed: null, at: 0 });
    pageSeason.set(title, season);
    // from cache whatever its age (the loop refreshes stale live pages one by one); edited or missing pages render now
    await render(title, { revid, maxAgeMs: queue.has(title) ? 0 : Infinity }, queue.has(title) ? 'edited' : 'not cached or new revision');
    if (queue.delete(title)) edited(title);
  }
}

function writeChanged() {
  const changed = [];
  for (const [season, s] of st) {
    if (!s.dirty) continue;
    s.dirty = false;
    const byTitle = new Map([...pages].filter(([, p]) => p.season === season).map(([t, p]) => [t, p.parsed]));
    const data = assemble(s.graph, byTitle, { now: Date.now(), sources: s.plan?.sources || [] });
    const file = `site/data/${season}.json`;
    const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    if (sameData(old, data)) continue;
    fs.writeFileSync(file, JSON.stringify(data));
    changed.push(season);
  }
  if (changed.length) writeSiteIndex();
  return changed;
}

/** A page was just rendered because it was edited: render it again a little later too. */
function edited(title) { const now = Date.now(); followUps.set(title, FOLLOW_UPS.map((d) => now + d)); }

/** The page most worth a render slot: an edited one, else a due follow-up, else the stalest live page past 30 min. */
function nextPage(now) {
  for (const t of queue) if (pages.has(t)) return [t, true, 'edited'];
  for (const [t, due] of followUps) {
    if (!pages.has(t)) { followUps.delete(t); continue; }
    if (due[0] <= now) { due.shift(); if (!due.length) followUps.delete(t); return [t, false, 'follow-up after edit']; }
  }
  let best = null;
  for (const [t, p] of pages) {
    if (isLive(p.ev, now) && now - p.at >= staleAfter(p.ev, now) && (!best || p.at < pages.get(best).at)) best = t;
  }
  return best ? [best, false, 'live, render over 30 min old'] : null;
}

const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
let since = state.since || new Date(Date.now() - 10 * 6e4).toISOString();
let seen = new Set(state.seen || []);
log(`watching ${seasons.join(', ')} from ${since}`);
for (const s of seasons) await load(s);

let lastPoll = 0, lastPublish = 0, pending = [];
function publish() {
  const list = [...new Set(pending)].join(' ');
  pending = []; lastPublish = Date.now();
  log(`data changed: ${list}`);
  if (!publishCmd) return;
  try { execSync(publishCmd, { stdio: 'inherit', env: { ...process.env, CHANGED_SEASONS: list } }); }
  catch (e) { log(`publish failed: ${e.message}`); }
}
async function step() {
  const now = Date.now();
  if (now - lastPoll >= POLL) {
    lastPoll = now;
    const changes = (await client.recentChanges(since)).filter((c) => !seen.has(c.rcid));
    const tracked = changes.filter((c) => (c.ns === 130 && bracketPage.has(c.title.split(' ')[1])) || pageSeason.has(c.title)).length;
    log(`poll: ${changes.length} edits on the wiki, ${tracked} in the tree; ${queue.size} queued, ${followUps.size} follow-ups`);
    if (changes.length) {
      since = changes.at(-1).timestamp;
      seen = new Set(changes.filter((c) => c.timestamp === since).map((c) => c.rcid)); // rcstart is inclusive
      const plan = planChanges(changes, { pageSeason, bracketPage, seasons });
      plan.pages.forEach((t) => queue.add(t));
      if (plan.pages.size || plan.rediscover.size) log(`${changes.length} edits -> render ${[...plan.pages].join(', ') || '-'}; read again ${[...plan.rediscover].join(', ') || '-'}`);
      for (const s of plan.rediscover) await load(s);
    }
    for (const [s, x] of st) if (now - x.discoveredAt >= REDISCOVER_EVERY) await load(s);
    fs.mkdirSync('cache', { recursive: true });
    fs.writeFileSync(STATE, JSON.stringify({ since, seen: [...seen] }));
  }
  const next = nextPage(Date.now());
  const t = next?.[0];
  if (t) { queue.delete(t); await render(t, { force: true, revid: pages.get(t).revid }, next[2]); if (next[1]) edited(t); } // revid: the cache key a restart checks
  pending.push(...writeChanged());
  if (pending.length && Date.now() - lastPublish >= PUBLISH_GAP) publish();
  return t;
}
while (Date.now() < endAt) {
  let busy = false;
  try { busy = Boolean(await step()); }
  catch (e) { log(`error: ${e.message}; retrying in a minute`); await new Promise((r) => setTimeout(r, 60e3)); continue; }
  if (!busy) await new Promise((r) => setTimeout(r, Math.max(1e3, Math.min(lastPoll + POLL, endAt) - Date.now())));
}
pending.push(...writeChanged());
if (pending.length) publish();
log('done');
