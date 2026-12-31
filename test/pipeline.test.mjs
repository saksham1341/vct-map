import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Watcher, POLL, IDLE_POLL, PARSE_GAP, FOLLOW_UPS } from '../src/pipeline.mjs';

// a season of two events (one live), each page showing one bracket; time is simulated
const DAY = 864e5, T0 = Date.parse('2027-01-10T12:00:00Z');
const graph = { events: [
  { id: 'VCT/2027/A', page: 'VCT/2027/A', revid: 1, exists: true, external: false, stagePages: ['VCT/2027/A/Playoffs'], sdate: '2027-01-08', edate: '2027-01-20' },
  { id: 'VCT/2027/B', page: 'VCT/2027/B', revid: 1, exists: true, external: false, stagePages: [], sdate: '2026-10-01', edate: '2026-10-05' },
] };
const bracketOf = { 'VCT/2027/A': 'aaa', 'VCT/2027/A/Playoffs': 'ppp', 'VCT/2027/B': 'bbb' };

function world() {
  const w = { t: T0, renders: [], edits: [], polls: [], version: new Map() };
  const memory = new Map();
  w.store = { get: (k) => structuredClone(memory.get(k)), put: (k, v) => void memory.set(k, structuredClone(v)) };
  w.client = {
    lastParse: 0,
    async render(title) { w.renders.push([title, w.t]); this.lastParse = w.t; const v = w.version.get(title) || 0; return { html: `<a href="/valorant/Match:ID_${bracketOf[title]}_R01-M001">v${v}</a>`, at: w.t }; },
    async recentChanges() { w.polls.push(w.t); return w.edits.splice(0); },
  };
  w.make = () => new Watcher({ client: w.client, store: w.store, seasons: ['2027'], now: () => w.t,
    discoverFn: async () => structuredClone(graph),
    assembleFn: (g, pages) => ({ season: 2027, generated: String(w.t), pages: [...pages.keys()].sort().map((t) => [t, w.version.get(t) || 0]) }) });
  // run steps until simulated time `until`, jumping the clock by each step's wait
  w.run = async (watcher, until) => { const out = []; while (w.t < until) { const r = await watcher.step(); out.push(...await watcher.changed()); w.t += Math.max(1e3, Math.min(r.wait, until - w.t)); } return out; };
  return w;
}

test('renders keep 30 s apart, an edited bracket renders its page with follow-ups, and data is handed out only on change', async () => {
  const w = world();
  const watcher = w.make();
  let out = await w.run(watcher, T0 + 3 * 6e4);
  // all three pages rendered once at start, 30 s apart; the season handed out once, when complete
  assert.deepEqual(w.renders.map(([t]) => t).sort(), ['VCT/2027/A', 'VCT/2027/A/Playoffs', 'VCT/2027/B']);
  for (let i = 1; i < w.renders.length; i++) assert.ok(w.renders[i][1] - w.renders[i - 1][1] >= PARSE_GAP);
  assert.equal(out.length, 1);

  // a result is entered on a match of the Playoffs bracket
  w.renders.length = 0;
  w.version.set('VCT/2027/A/Playoffs', 1);
  w.edits.push({ rcid: 1, ns: 130, title: 'Match:ID ppp R01-M001', timestamp: new Date(w.t).toISOString() });
  const edit = w.t;
  out = await w.run(watcher, edit + 20 * 6e4);
  const pl = w.renders.filter(([t]) => t === 'VCT/2027/A/Playoffs').map(([, at]) => at - edit);
  assert.equal(pl.length, 3); // the edit, then the two follow-ups
  assert.ok(pl[0] <= POLL + PARSE_GAP);
  FOLLOW_UPS.forEach((d, i) => assert.ok(pl[i + 1] - pl[0] >= d && pl[i + 1] - pl[0] < d + POLL + PARSE_GAP));
  assert.equal(out.length, 1); // follow-ups rendered the same thing: nothing new handed out
  assert.ok(!w.renders.some(([t]) => t === 'VCT/2027/B')); // the finished event isn't touched
  for (let i = 1; i < w.renders.length; i++) assert.ok(w.renders[i][1] - w.renders[i - 1][1] >= PARSE_GAP);
});

test('a restart resumes from the store: nothing renders again and the render gap still holds', async () => {
  const w = world();
  await w.run(w.make(), T0 + 3 * 6e4);
  const last = w.renders.at(-1)[1];
  w.renders.length = 0;
  w.client.lastParse = 0; // a fresh process knows nothing...
  w.t = last + 1e3;
  const out = await w.run(w.make(), w.t + 2 * 6e4); // ...but the store does
  assert.deepEqual(w.renders, []);
  assert.deepEqual(out, []);
});

test('polls every minute while an event is live, every 5 minutes when none is, and every minute again after an edit', async () => {
  const gaps = (ps) => ps.slice(1).map((t, i) => t - ps[i]);
  const live = world();
  await live.run(live.make(), T0 + 30 * 6e4);
  assert.ok(gaps(live.polls).every((g) => g <= POLL + PARSE_GAP));

  const quiet = world();
  quiet.t = Date.parse('2027-03-01T00:00:00Z'); // both events long over
  const watcher = quiet.make();
  await quiet.run(watcher, quiet.t + 60 * 6e4);
  const idle = gaps(quiet.polls.slice(1));
  assert.ok(idle.length >= 8 && idle.every((g) => g >= IDLE_POLL && g <= IDLE_POLL + PARSE_GAP));

  // an edit on a tracked page: polling tightens while it is followed up
  quiet.polls.length = 0;
  quiet.edits.push({ rcid: 9, ns: 0, title: 'VCT/2027/B', timestamp: new Date(quiet.t).toISOString() });
  await quiet.run(watcher, quiet.t + 10 * 6e4);
  assert.ok(gaps(quiet.polls.slice(1)).some((g) => g <= POLL + PARSE_GAP));
});

test('a season saved by older code, which read less from the wiki, is read again straight away and once', async () => {
  const w = world(); let reads = 0;
  const make = () => { const x = w.make(), f = x.discoverFn; x.discoverFn = (...a) => { reads++; return f(...a); }; return x; };
  await w.run(make(), T0 + 3 * 6e4); assert.equal(reads, 1);
  const { format, ...old } = w.store.get('graph:2027'); w.store.put('graph:2027', old);
  await w.run(make(), w.t + 3 * 6e4); assert.equal(reads, 2);
  await w.run(make(), w.t + 3 * 6e4); assert.equal(reads, 2);
});
