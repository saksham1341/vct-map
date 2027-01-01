import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readMatchPage, readInline, shown, played } from '../src/matches.mjs';
import { readHtml } from '../src/html.mjs';
import { bracketIds } from '../src/watch.mjs';
import { Watcher } from '../src/pipeline.mjs';
const fixture = (f) => fs.readFileSync(new URL(`fixtures/${f}`, import.meta.url), 'utf8'), H = 36e5, T0 = Date.parse('2027-01-20T12:00:00Z');

test('a match page gives ten players over the whole match', () => {
  const { maps, players } = readMatchPage(fixture('match_CHAMP26GrA_0001.html')), cry = players.find((p) => p.id === 'Cryocells');
  assert.equal(maps, 2); assert.equal(players.length, 10); assert.deepEqual([cry.kills, cry.deaths, cry.acs, cry.side, cry.agents], [45, 23, 283, 0, ['Chamber', 'Cypher']]); assert.equal(players.filter((p) => p.side === 1).length, 5);
  assert.deepEqual(readMatchPage('<div></div>'), { maps: 0, players: [] });
});
test('players written into the event page (China) are added up per match', () => {
  const w = fixture('match_china_inline.wiki'), { maps, players } = readInline(w, 'i5M6lIKAhA_R01-M001'); assert.ok(maps >= 2); assert.equal(players.length, 10);
  const q = players.find((p) => p.id === 'qiutiaN'); assert.equal(q.side, 0); assert.ok(q.kills > 16 && q.acs > 50 && q.acs < 400); assert.ok(q.agents.includes('sova'));
  assert.notDeepEqual(readInline(w, 'i5M6lIKAhA_R01-M002').players, players); assert.equal(readInline(w, 'nope_0001').maps, 0); assert.equal(readInline(w, 'i5M6lIKAhA_R09-M001').maps, 0);
});
const match = ({ id, at, over = false, score = ['0', '0'], page = true, list = true, hour = '17:00' }) => `<div class="brkts-matchlist-match"><div class="brkts-matchlist-opponent" aria-label="FNATIC"></div><div class="brkts-matchlist-opponent" aria-label="Team Liquid"></div><div class="brkts-popup"><span class="timer-object" data-timestamp="${at / 1000}"${over ? ' data-finished="finished"' : ''}>January 20, 2027 - ${hour}</span><span class="match-info-header-scoreholder-upper"><span class="match-info-header-scoreholder-score">${score[0]}</span>:<span class="match-info-header-scoreholder-score">${score[1]}</span></span><a href="${page ? `/valorant/Match:ID_${id}` : `/valorant/index.php?title=Match:ID_${id}&amp;action=edit&amp;redlink=1`}">x</a></div></div>`;
test('event pages give start, teams and result, from match lists too; no hour, no match', () => {
  const r = (o) => readHtml(match({ id: 'grp_0001', at: T0, ...o })).matches;
  assert.deepEqual(r({}), [{ id: 'grp_0001', at: T0, teams: ['FNATIC', 'Team Liquid'], over: false, score: ['0', '0'], page: true }]);
  assert.deepEqual(r({ over: true, score: ['1', '2'], page: false }).map((m) => [m.over, m.score, m.page]), [[true, ['1', '2'], false]]); assert.deepEqual(r({ hour: '' }), []);
  assert.deepEqual([...bracketIds(match({ id: 'grp_0001', at: T0 }))], ['grp']);
});
test('who won goes with each player; walkovers and draws have no maps or winner', () => {
  const m = { id: 'a', at: T0, teams: ['A', 'B'], over: true, score: ['2', '1'] }, k = { players: [{ id: 'x', side: 0 }, { id: 'y', side: 1 }] };
  assert.deepEqual(shown(m, k).players.map((p) => [p.team, p.won]), [['A', true], ['B', false]]); assert.equal(played(['W', 'FF']), null); assert.equal(shown({ ...m, over: false }, k).players, undefined);
});

/** A season of one event page; time is simulated. */
function world(first) {
  const w = { t: T0, match: first, stats: '', renders: [], edits: [], wiki: '' }, memory = new Map(), store = { get: (k) => structuredClone(memory.get(k)), put: (k, v) => void memory.set(k, structuredClone(v)) };
  const client = { lastParse: 0, async render(title) { w.renders.push(title); this.lastParse = w.t; return { html: title.startsWith('Match:') ? w.stats : match(w.match), at: w.t }; }, async wikitext(ts) { return new Map(ts.map((t) => [t, { title: t, text: w.wiki }])); }, async recentChanges() { return w.edits.splice(0); } };
  const graph = { events: [{ id: 'E', page: 'VCT/2027/E', revid: 1, exists: true, external: false, stagePages: [], sdate: '2027-01-15', edate: '2027-01-30' }] };
  w.make = () => new Watcher({ client, store, seasons: ['2027'], now: () => w.t, discoverFn: async () => structuredClone(graph), assembleFn: () => ({ season: 2027, rosters: undefined }) });
  w.run = async (x, ms) => { const end = w.t + ms; let last = null; while (w.t < end) { const r = await x.step(); for (const c of await x.changed()) last = c.data; w.t += Math.max(1e3, Math.min(r.wait, end - w.t)); } return last; };
  return w;
}
test('a finished match goes out with its numbers as soon as all maps have them', async () => {
  const w = world({ id: 'CHAMP26GrA_0001', at: T0 + H }), x = w.make(); assert.deepEqual((await w.run(x, 5 * 6e4)).matches.map((m) => [m.id, m.over]), [['CHAMP26GrA_0001', false]]);
  w.t = T0 + 3 * H; w.match = { ...w.match, over: true, score: ['2', '0'] }; w.edits.push({ rcid: 1, ns: 130, title: 'Match:ID CHAMP26GrA 0001', timestamp: new Date(w.t).toISOString() });
  let m = (await w.run(x, 3 * 6e4)).matches[0]; assert.equal(m.over, true); assert.equal(m.players, undefined);
  w.stats = fixture('match_CHAMP26GrA_0001.html'); m = (await w.run(x, 3 * 6e4)).matches[0]; assert.equal(m.players.length, 10); assert.deepEqual(m.players.slice(0, 1).map((p) => [p.team, p.won]), [['FNATIC', true]]);
  const n = w.renders.filter((t) => t.startsWith('Match:')).length; await w.run(x, H); assert.equal(w.renders.filter((t) => t.startsWith('Match:')).length, n, 'read once');
  const again = w.make(); await again.init(); await w.run(again, 5 * 6e4); assert.equal(w.renders.filter((t) => t.startsWith('Match:')).length, n, 'also after a restart');
});
test('no numbers anywhere: says so after three hours; a walkover at once', async () => {
  const w = world({ id: 'q_R01-M001', at: T0 - H, over: true, score: ['2', '0'], page: false }), x = w.make(); assert.equal((await w.run(x, 10 * 6e4)).matches[0].none, undefined); assert.equal((await w.run(x, 3 * H + 6e5)).matches[0].none, true);
  const v = world({ id: 'q_R01-M001', at: T0 - H, over: true, score: ['W', 'FF'], page: false }); assert.equal((await v.run(v.make(), 10 * 6e4)).matches[0].none, true);
});
