import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { logoColours } from '../src/logo.mjs';
import { Watcher } from '../src/pipeline.mjs';

/** A PNG from rows of [r, g, b, a]; checksums are left empty, the reader doesn't use them. */
export function png(w, h, at) {
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y), y * (1 + w * 4) + 1 + x * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const RED = [230, 20, 30, 255], BLUE = [20, 60, 220, 255], NAVY = [2, 27, 63, 255], BLACK = [10, 10, 10, 255], NONE = [0, 0, 0, 0];

test('a logo gives its main colour and a second one', () => {
  assert.deepEqual(logoColours(png(20, 20, (x) => (x < 12 ? RED : BLUE)), 'x'), ['#E6141E', '#143CDC']);
  assert.deepEqual(logoColours(png(20, 20, (x) => (x < 12 ? RED : NONE)), 'x'), ['#E6141E', '#ECE8E1']);
  assert.deepEqual(logoColours(png(20, 20, (x) => (x < 14 ? NAVY : RED)), 'x')[0], '#E6141E', 'a nearly black colour is not the main one');
  const plain = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => logoColours(png(8, 8, () => BLACK), n)[0]);
  assert.deepEqual([...new Set(plain)].sort(), ['#2B2829', '#ECE8E1'], 'black logos are dark or light cards');
});
test('a file that is not a usable logo gives null, whatever is in it', () => {
  const ok = png(20, 20, () => RED), huge = Buffer.from(ok); huge.writeUInt32BE(60000, 16); huge.writeUInt32BE(60000, 20);
  for (const b of [Buffer.alloc(0), Buffer.from('<html>'), ok.subarray(0, 60), huge, png(9, 9, () => NONE)]) assert.equal(logoColours(b, 'x'), null);
});

const HOUR = 36e5;
function world({ rosters, pages, files }) {
  const w = { t: Date.parse('2027-03-01T00:00:00Z'), asked: [], kv: new Map(), rosters, pages, files };
  w.store = { get: (k) => structuredClone(w.kv.get(k)), put: (k, v) => { w.kv.set(k, structuredClone(v)); } };
  w.client = { lastParse: 0, recentChanges: async () => [],
    teamLogos: async (teams) => { w.asked.push(teams.length); return new Map(teams.filter((t) => pages[t]).map((t) => [t, pages[t]])); },
    image: async (url) => { w.asked.push(url); if (files[url] instanceof Error) throw files[url]; return files[url] ?? null; } };
  w.make = () => new Watcher({ client: w.client, store: w.store, seasons: ['2027'], now: () => w.t, discoverFn: async () => ({ events: [], edges: [] }),
    assembleFn: () => ({ season: 2027, generated: String(w.t), rosters: w.rosters.map((team) => ({ team, players: [] })) }) });
  w.run = async (x, ms) => { const out = [], until = w.t + ms; while (w.t < until) { let wait = 6e4; try { wait = (await x.step()).wait; out.push(...await x.changed()); } catch { /* the host waits a minute and goes on */ } w.t += Math.max(2e3, Math.min(wait, 6e4)); } return out; };
  return w;
}
const colours = (d) => Object.fromEntries(d.rosters.map((t) => [t.team, t.colours]));

test('teams get colours by themselves, also ones that join later, and each logo is fetched once', async () => {
  const w = world({ rosters: ['Reds', 'No Page'], pages: { Reds: 'u/red', Blues: 'u/blue' }, files: { 'u/red': png(9, 9, () => RED), 'u/blue': png(9, 9, () => BLUE) } }), x = w.make();
  const first = await w.run(x, HOUR);
  assert.deepEqual(first.map((x) => colours(x.data)), [{}, { Reds: ['#E6141E', '#ECE8E1'], 'No Page': null }], 'a team is sent once its logo has been looked at');
  w.rosters = ['Reds', 'No Page', 'Blues']; x.dirty.add('2027');
  const later = await w.run(x, HOUR);
  assert.deepEqual(colours(later.at(-1).data), { Reds: ['#E6141E', '#ECE8E1'], 'No Page': null, Blues: ['#143CDC', '#ECE8E1'] });
  await w.run(w.make(), HOUR); // a restart
  assert.deepEqual(w.asked, [2, 'u/red', 1, 'u/blue']);
  const y = w.make(); await w.run(y, 8 * 24 * HOUR);
  assert.deepEqual(w.asked.slice(4), [3], 'a week later: one look at where the logos are, none fetched again');
  w.pages.Reds = 'u/new'; w.files['u/new'] = png(9, 9, () => BLUE); delete w.pages.Blues;
  const changed = await w.run(y, 8 * 24 * HOUR);
  assert.deepEqual(changed.map((c) => colours(c.data)), [{ Reds: ['#143CDC', '#ECE8E1'], 'No Page': null, Blues: ['#143CDC', '#ECE8E1'] }], 'a new logo gives new colours; one that is gone leaves the old ones');
  assert.deepEqual(w.asked.slice(5).filter((a) => typeof a === 'string'), ['u/new']);
});
test('colours checked by hand win, without asking the wiki', async () => {
  const w = world({ rosters: ['LOUD'], pages: { LOUD: 'u/red' }, files: { 'u/red': png(9, 9, () => RED) } }), out = await w.run(w.make(), HOUR);
  assert.deepEqual(out.map((x) => colours(x.data)), [{ LOUD: ['#13FD00', '#0B0B0D'] }]); assert.deepEqual(w.asked, []);
});
test('a logo that cannot be fetched never stops the watcher', async () => {
  const w = world({ rosters: ['Reds', 'Blues'], pages: { Reds: 'u/red', Blues: 'u/blue' }, files: { 'u/red': new Error('refused'), 'u/blue': png(9, 9, () => BLUE) } }), x = w.make();
  await w.run(x, 2 * HOUR); assert.ok(w.asked.filter((a) => a === 'u/red').length <= 3); w.files['u/red'] = png(9, 9, () => RED);
  const out = await w.run(x, 7 * HOUR); assert.deepEqual(colours(out.at(-1).data), { Reds: ['#E6141E', '#ECE8E1'], Blues: ['#143CDC', '#ECE8E1'] });
});
test('trouble with logos holds up neither the teams nor the polling', async () => {
  for (const broken of ['teamLogos', 'image']) {
    const names = Array.from({ length: 120 }, (_, i) => `T${i}`), w = world({ rosters: names, pages: Object.fromEntries(names.map((n) => [n, `u/${n}`])), files: {} }), polls = []; let fails = 0;
    w.client[broken] = async () => { fails++; throw Object.assign(new Error('refused'), { status: 403 }); }; w.client.recentChanges = async () => { polls.push(w.t); return []; };
    const x = w.make(), start = w.t; let all = null, threw = 0; while (w.t < start + 3 * HOUR) { let wait = 6e4; try { wait = (await x.step()).wait; } catch { threw++; } for (const c of await x.changed()) if (c.data.rosters.length === 120) all ??= w.t; w.t += Math.max(2e3, Math.min(wait, 6e4)); }
    assert.equal(threw, 0); assert.ok(all && all - start < 10 * 6e4, `${broken}: teams are out after ${(all - start) / 6e4} min`); assert.ok(fails <= 4, `${fails} tries in 3 hours`);
    assert.ok(Math.max(...polls.slice(1).map((t, i) => t - polls[i])) <= 6 * 6e4);
  }
});
test('a picture made to be expensive is refused at once', () => {
  const b = png(20, 20, () => RED); b[24] = 200; b.writeUInt32BE(2000, 16); b.writeUInt32BE(2000, 20); const t = performance.now(); assert.equal(logoColours(b, 'x'), null); assert.ok(performance.now() - t < 200);
  assert.equal(logoColours(Buffer.alloc(3e6), 'x'), null); const p = png(20, 20, () => RED), q = Buffer.concat([p.subarray(0, 33), Buffer.from([0, 0, 0, 3]), Buffer.from('PLTE'), Buffer.from([1, 2, 3, 0, 0, 0, 0]), p.subarray(33)]); q[25] = 3; assert.ok([null].includes(logoColours(q, 'x')));
});
