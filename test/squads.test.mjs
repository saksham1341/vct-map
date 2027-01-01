import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSquads, readTags, readFormer } from '../src/html.mjs';
import { signed } from '../src/rosters.mjs';
import { Watcher } from '../src/pipeline.mjs';

const row = (page, name, date, role) => `<tr class="table2&#95;&#95;row--body"><td><b><span class="inline-player"><span class="flag"><img alt="x"/></span>&#160;<a href="/valorant/${page}" title="${page}">${name}</a></span></b>&#160;<i title="Captain"></i></td><td>Some One</td>${role == null ? '' : `<td>${role}</td>`}<td>${date} <sup><a href="#c">&#91;1&#93;</a></sup></td></tr>`;
const table = (...rows) => `<div class="table2"><table><tbody><tr><th>ID</th><th>Name</th><th>Join Date</th></tr>${rows.join('')}</tbody></table></div>`;
test('squads are read from the wiki: page, name, role and date; no table means nothing known', () => {
  const html = `<div id="sq0">${table(row('Bang', 'bang', '2025-11-07', ''), row('CyvOph', 'CyvOph', '2026-11-24', 'Substitute'), row('Kassielsy (page does not exist)', 'Kassielsy', '2026-12-??'))}</div><div id="sq1">Mix Team</div>`;
  assert.deepEqual(readSquads(html, 2), [[{ id: 'Bang', name: 'bang', role: '', joined: '2025-11-07' }, { id: 'CyvOph', name: 'CyvOph', role: 'Substitute', joined: '2026-11-24' }, { id: 'Kassielsy', name: 'Kassielsy', role: '', joined: '2026-12' }], []]);
});

const P = (...n) => n.map((id) => ({ id, name: id })), S = (names, joined = '2026-11-25', role = '') => names.map((n) => ({ id: n[0].toUpperCase() + n.slice(1), name: n, role, joined }));
const T = (team, players, tier = 'vct') => ({ team, region: 'EMEA', event: 'K', tier, players }), ids = (r, team = r[0].team) => r.find((t) => t.team === team).players.map((p) => p.id);
const go = (teams, squads, o = {}) => signed(teams, squads, { since: () => '2026-12-01', ...o });
test('who is signed counts, and players keep the id and place they had', () => {
  assert.deepEqual(ids(go([T('M8', P('alfajer', 'Boaster', 'magnum', 'ruxic'))], { M8: S(['alfajer', 'boaster', 'kozzy', 'magnum', 'ruxic']) })), ['alfajer', 'Boaster', 'magnum', 'ruxic', 'Kozzy']);
  assert.deepEqual(ids(go([T('A', P('a', 'b', 'c', 'd', 'old'))], { A: S(['new', 'a', 'b', 'c', 'd']) })), ['a', 'b', 'c', 'd', 'New'], 'someone who left is out');
  assert.deepEqual(ids(go([T('A', P('whzy', 'b', 'c', 'd', 'e'))], { A: S(['whz', 'b', 'c', 'd', 'e']) }, { same: { Whzy: 'Whz' } })), ['whzy', 'b', 'c', 'd', 'e'], 'a renamed page is the same person');
});
test('substitutes, stand-ins, trials, inactive players and staff are not listed; players on loan are', () => {
  const sq = [...S(['a', 'b', 'c', 'd']), ...S(['l'], '2026-11-20', 'Loan'), ...['Substitute', 'Stand-in', 'Inactive', 'Head Coach', 'Trial'].flatMap((r, i) => S([`x${i}`], '2026-11-20', r))];
  assert.deepEqual(ids(go([T('A', P('a', 'b', 'c', 'd'))], { A: sq })), ['a', 'b', 'c', 'd', 'L']);
});
test('where the team page is empty, unfinished or older than the event, the event’s list stays', () => {
  const card = P('a', 'b', 'c', 'd', 'e');
  assert.deepEqual(ids(go([T('A', card, 'qualifier')], { A: [] })), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(ids(go([T('A', card)], { A: [...S(['a', 'b']), ...S(['n'], '2026-12-20')] })), ['a', 'b', 'c', 'd', 'e', 'N'], 'fewer than five signed: both');
  assert.deepEqual(ids(go([T('A', card)], { A: S(['a', 'v', 'w', 'x', 'y'], '2026-02-17') })), ['a', 'b', 'c', 'd', 'e'], 'a page nobody kept up');
  assert.deepEqual(ids(go([T('A', card)], { A: S(['v', 'w', 'x', 'y', 'z'], '2026-12-14') })), ['V', 'W', 'X', 'Y', 'Z'], 'a whole new team after the event');
});
test('nobody is on two teams: signed beats listed, the later signing beats the earlier', () => {
  const out = go([T('A', P('a', 'b', 'c', 'd', 'e')), T('B', P('f', 'g', 'h', 'i', 'e'))], { A: S(['a', 'b', 'c', 'd', 'e']), B: [] }); assert.deepEqual(ids(out, 'B'), ['f', 'g', 'h', 'i']);
  const two = go([T('A', P('a', 'b', 'c', 'd', 'e')), T('B', P('f', 'g', 'h', 'i'))], { A: S(['a', 'b', 'c', 'd', 'e']), B: S(['f', 'g', 'h', 'i', 'e'], '2026-12-20') }); assert.deepEqual([ids(two, 'A'), ids(two, 'B')], [['a', 'b', 'c', 'd'], ['f', 'g', 'h', 'i', 'e']]);
});

const MIN = 6e4, HOUR = 36e5;
function world(n = 2) {
  const w = { t: Date.parse('2027-03-01T00:00:00Z'), kv: new Map(), reads: [], edits: [], squads: {}, teams: Array.from({ length: n }, (_, i) => `T${i}`), fail: false };
  w.store = { get: (k) => structuredClone(w.kv.get(k)), put: (k, v) => { w.kv.set(k, structuredClone(v)); } };
  w.client = { lastParse: 0, recentChanges: async () => w.edits.splice(0), redirects: async () => new Map(), squads: async (teams) => { w.client.lastParse = w.t; w.reads.push([w.t, teams.length]); if (w.fail) throw new Error('refused'); return teams.map((t) => w.squads[t] || []); } };
  w.make = () => new Watcher({ client: w.client, store: w.store, seasons: ['2027'], now: () => w.t, discoverFn: async () => ({ events: [{ id: 'K', sdate: '2027-02-01' }], edges: [] }),
    assembleFn: () => ({ season: 2027, generated: String(w.t), rosters: w.teams.map((t) => T(t, P('a', 'b', 'c', 'd').map((p) => ({ id: p.id + t, name: p.name })))) }) });
  w.run = async (x, ms) => { const out = [], until = w.t + ms; while (w.t < until) { let wait = MIN; try { wait = (await x.step()).wait; out.push(...await x.changed()); } catch { /* the host waits a minute */ } w.t += Math.max(2e3, Math.min(wait, MIN)); } return out; };
  return w;
}
test('squads are read 25 teams at a time, and no roster goes out before its squad was looked at', async () => {
  const w = world(60); w.squads.T0 = S(['aT0', 'bT0', 'cT0', 'dT0', 'new']); const out = await w.run(w.make(), HOUR);
  assert.deepEqual(w.reads.map((r) => r[1]), [25, 25, 10]); assert.ok(w.reads.slice(1).every((r, i) => r[0] - w.reads[i][0] >= 30e3));
  assert.ok(out.every((o) => !o.data.rosters || o.data.rosters.length === 60)); assert.deepEqual(ids(out.at(-1).data.rosters, 'T0'), ['aT0', 'bT0', 'cT0', 'dT0', 'New']);
});
test('a signing in the transfer log is picked up within the hour, without reading over and over; a restart keeps what was read', async () => {
  const w = world(), x = w.make(); await w.run(x, 2 * HOUR); assert.equal(w.reads.length, 1);
  w.squads.T1 = S(['aT1', 'bT1', 'cT1', 'dT1', 'kozzy']); for (let i = 0; i < 9; i++) w.edits.push({ rcid: i + 1, ns: 0, title: 'Player Transfers/2027/March', timestamp: new Date(w.t + i).toISOString() });
  const out = await w.run(x, HOUR); assert.ok(ids(out.at(-1).data.rosters, 'T1').includes('Kozzy')); assert.ok(w.reads.length <= 3, `${w.reads.length}`);
  const before = w.reads.length, y = w.make(); await w.run(y, HOUR); assert.equal(w.reads.length, before);
  await w.run(y, 25 * HOUR); assert.ok(w.reads.length > before, 'looked at again every day anyway');
});
test('when squads cannot be read, results still go out and the last rosters stay as they were', async () => {
  const w = world(); w.fail = true; const out = await w.run(w.make(), 2 * HOUR); assert.ok(out.length >= 1); assert.ok(out.every((o) => o.data.rosters === undefined)); assert.ok(w.reads.length <= 10, `${w.reads.length} tries`);
});
test('the first time, rosters go out only once every squad was looked at, also when results change meanwhile', async () => {
  const w = world(60), x = w.make(), sizes = [], until = w.t + HOUR;
  while (w.t < until) { const { wait } = await x.step(); x.dirty.add('2027'); for (const o of await x.changed()) sizes.push(o.data.rosters?.length ?? 0); w.t += Math.max(2e3, Math.min(wait, MIN)); }
  assert.deepEqual([...new Set(sizes)], [0, 60]);
});
test('with signed rosters off, the event’s lists go out as before and no squad is read', async () => {
  const w = world(), x = w.make(); x.signed = false; const out = await w.run(x, HOUR);
  assert.deepEqual(ids(out.at(-1).data.rosters, 'T0'), ['aT0', 'bT0', 'cT0', 'dT0']); assert.equal(w.reads.length, 0);
});
test('pages of a season no longer watched leave the queue', async () => {
  const w = world(); w.kv.set('state', { queue: ['VCT/2025/Old'], followUps: [], since: new Date(w.t).toISOString() }); await w.run(w.make(), HOUR);
  assert.deepEqual(w.kv.get('state').queue, []);
});
test('official short names come with the squads; nothing odd gets through', () => {
  const a = (t) => `<span class="name"><a href="/valorant/X" title="X">${t}</a></span>`;
  assert.deepEqual(readTags(`<div id="tg0"><a href="/valorant/X"><img alt="X"/></a>${a('FNC')}</div><div id="tg1">No such team</div><div id="tg2">${a('KR&Uuml;')}</div><div id="tg3">${a('Far too long')}</div>`, 5), ['FNC', null, 'KRÜ', null, null]);
});
test('rosters carry the short names; ones read before there were any are read again, and a slip does not lose one', async () => {
  const w = world(), read = w.client.squads; await w.run(w.make(), HOUR); for (const t of ['T0', 'T1']) { const q = w.kv.get('squads'); delete q.teams[t].tag; }
  let tags = ['FNC', null]; w.client.squads = async (teams) => Object.assign(await read(teams), { tags: teams.map((t) => tags[Number(t.slice(1))]) });
  const x = w.make(), tagOf = (out) => out.at(-1).data.rosters.map((t) => t.tag); assert.deepEqual(tagOf(await w.run(x, HOUR)), ['FNC', undefined]); const n = w.reads.length; await w.run(x, HOUR); assert.equal(w.reads.length, n, 'a team without one is not asked about over and over');
  tags = [null, 'PRX']; assert.deepEqual(tagOf(await w.run(x, 25 * HOUR)), ['FNC', 'PRX']);
});

const left = (page, joined, gone) => `<tr><td><a href="/valorant/${page}" title="${page}">${page}</a></td><td>Some One</td><td>${joined} <sup>[1]</sup></td><td>${gone} <sup>[2]</sup></td><td></td></tr>`;
test('former squads are read: the latest leaving date of each', () => {
  const html = `<div id="fm0"><table><tr><th>ID</th></tr>${left('Flicker', '2026-07-14', '2026-12-31')}${left('Flicker', '2025-01-02', '2026-01-20')}${left('XoNs', '2026-11-27', '2026-12-??')}</table></div><div id="fm1"></div>`;
  assert.deepEqual(readFormer(html, 2), [{ Flicker: '2026-12-31', XoNs: '2026-12' }, {}]);
});
test('whoever the team page says has left is out, however few that leaves (DRX, 31 December 2026)', () => {
  const card = [T('DRX', P('Yong', 'Flicker', 'apeX', 'XoNs', 'NGen'), 'qualifier')], gone = { DRX: { Flicker: '2026-12-31', ApeX: '2026-12-31', XoNs: '2026-12-31', NGen: '2026-12-31', BeYN: '2026-10-22' } };
  assert.deepEqual(ids(go(card, { DRX: [...S(['Yong'], '2026-03-17'), ...S(['winter'], '2026-12-08'), ...S(['oonzmlp'], '2027-01-01')] }, { left: gone })), ['Yong', 'Winter', 'Oonzmlp']);
  assert.deepEqual(ids(go(card, { DRX: S(['Yong'], '2026-03-17') }, { left: gone })), ['Yong'], 'also before anyone new has joined');
  assert.deepEqual(ids(go([T('A', P('a', 'b', 'c', 'd', 'e'))], { A: S(['a', 'b', 'c', 'd']) }, { left: { A: { E: '2023-01-18' } } })), ['a', 'b', 'c', 'd', 'e'], 'left years ago and is back');
  assert.deepEqual(ids(go([T('A', P('a', 'b', 'c', 'd', 'e'))], { A: S(['a', 'b', 'c', 'd', 'e']) }, { left: { A: { E: '2026-12-20' } } })), ['a', 'b', 'c', 'd', 'e'], 'left and signed again');
});
test('who left is asked once, only where the page lacks someone, and a failure leaves the rest working', async () => {
  const w = world(3), asked = []; w.squads.T0 = S(['aT0', 'bT0', 'cT0']); w.squads.T1 = S(['aT1', 'bT1', 'cT1', 'dT1']); let fail = true;
  w.client.former = async (teams) => { asked.push(teams); if (fail) throw new Error('refused'); return teams.map(() => ({ DT0: '2026-12-31' })); };
  const x = w.make(); let out = await w.run(x, HOUR); assert.deepEqual(asked, [['T0']]); assert.deepEqual(ids(out.at(-1).data.rosters, 'T0'), ['aT0', 'bT0', 'cT0', 'dT0']);
  fail = false; out = await w.run(x, 25 * HOUR); assert.deepEqual(ids(out.at(-1).data.rosters, 'T0'), ['aT0', 'bT0', 'cT0']); const n = asked.length;
  await w.run(x, 25 * HOUR); assert.equal(asked.length, n, 'not asked again once known');
});
test('a page with a stray % in its name does not stop squads from being read', async () => {
  const w = world(1); w.squads.T0 = S(['aT0', 'bT0', '100%']); w.client.former = async () => [{ 'DT0': '2027-02-20', '5%er': '2027-02-20' }];
  const x = w.make(); await w.run(x, HOUR); w.edits.push({ rcid: 1, ns: 0, title: 'Player Transfers/2027/March', timestamp: new Date(w.t).toISOString() });
  const out = await w.run(x, 26 * HOUR); assert.ok(w.reads.length > 1); assert.deepEqual(ids(out.at(-1).data.rosters, 'T0'), ['aT0', 'bT0', 'cT0', '100%']);
});
