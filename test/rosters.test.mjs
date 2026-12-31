import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readPage } from '../src/wikitext.mjs';
import { buildGraph } from '../src/season.mjs';
import { assemble } from '../src/assemble.mjs';
import { buildRosters, rostersReply } from '../src/rosters.mjs';
import { diffSeason, applyPatch } from '../site/patch.js';

const wiki = (t) => fs.readFileSync(new URL(`./fixtures/${t.replace(/[^A-Za-z0-9]+/g, '_')}.wiki`, import.meta.url), 'utf8');
const kick = (r) => `VCT/2027/${r}/Kickoff`;
const parts = (t) => readPage(t, wiki(t)).participants;
const REGIONS = ['Pacific', 'EMEA', 'Americas', 'China'];

test('five players per team card; staff and substitutes left out', () => {
  const t1 = parts(kick('Pacific')).find((p) => p.team === 'T1');
  assert.deepEqual(t1.players.map((p) => p.name), ['stax', 'BuZz', 'iZu', 'crashies', 'TenZ']);
  const sen = parts(kick('Americas')).find((p) => p.team === 'Sentinels').players;
  assert.equal(sen.length, 5);
  assert.ok(!sen.some((p) => p.name === 'Zellsis'));
});

test('a linked page is the id, so shared nicknames stay apart', () => {
  const all = REGIONS.flatMap((r) => parts(kick(r))).flatMap((p) => p.players);
  assert.equal(all.find((p) => p.name === 'Neon').id, 'Neon (Argentine player)');
  assert.equal(all.find((p) => p.name === 'Ray').id, 'Ray (Korean player)');
});

const NOW = Date.parse('2027-04-25');
const P = (...n) => n.map((name) => ({ id: name, name }));
const ev = (id, kind, sdate, entrants, region = 'EMEA') => ({ id, kind, sdate, region, entrants });

test('the latest event near its start wins; empty lists and blank teams never do', () => {
  const out = buildRosters([
    ev('kick', 'kickoff', '2027-01-14', [{ team: 'A', players: P('a', 'b') }, { team: 'B', players: P('x') }, { team: null, players: P('z') }]),
    ev('cup1', 'cup', '2027-04-29', [{ team: 'A', players: P('a', 'c') }, { team: 'B', players: [] }]),
    ev('cup2', 'cup', '2027-08-05', [{ team: 'A', players: P('late') }]),
    ev('qual', 'qualifier', '2027-04-20', [{ team: 'Q', players: P('q') }]), // not a full team
  ], NOW);
  assert.deepEqual(out, [
    { team: 'A', region: 'EMEA', event: 'cup1', tier: 'vct', players: P('a', 'c') },
    { team: 'B', region: 'EMEA', event: 'kick', tier: 'vct', players: P('x') },
  ]);
});

const five = (x) => P(...[1, 2, 3, 4, 5].map((i) => x + i));
test('teams from regional qualifiers are listed too, not those of the open rounds before them', () => {
  const out = buildRosters([
    ev('VCT/2027/EMEA/Kickoff/Europe/Qualifier 1', 'qualifier', '2026-11-05', [{ team: 'Randoms', players: five('r') }]),
    ev('VCT/2027/EMEA/Cup 1/Brazil/Open Qualifier/2/Phase 1', 'qualifier', '2026-11-05', [{ team: 'Randoms', players: five('r') }]),
    ev('VCT/2027/EMEA/Kickoff/Europe', 'qualifier', '2026-11-25', [{ team: 'Up', players: five('u') }, { team: 'Low', players: [...five('l'), ...P('sub')] }, { team: 'a|b', players: five('x') }]),
    ev('kick', 'kickoff', '2027-01-14', [{ team: 'Up', players: five('v') }]),
    ev('VCT/2027/EMEA/Cup 1/Europe', 'qualifier', '2027-03-24', [{ team: 'Later', players: five('n') }]),
  ], Date.parse('2026-12-31'));
  assert.deepEqual(out.map((t) => [t.team, t.tier, t.event, t.players.length]), [['Low', 'qualifier', 'VCT/2027/EMEA/Kickoff/Europe', 5], ['Up', 'vct', 'kick', 5]]);
  assert.equal(out[1].players[0].id, 'v1');
});
test('someone on two teams is on the later one; a team left with too few is gone', () => {
  const quals = (sdate, team, players) => ev(`q${sdate}`, 'qualifier', sdate, [{ team, players }]), at = Date.parse('2026-12-31');
  assert.deepEqual(buildRosters([quals('2026-11-25', 'Old name', five('a')), quals('2026-12-10', 'New name', five('a'))], at).map((t) => t.team), ['New name']);
  const moved = buildRosters([quals('2026-12-20', 'Low', five('a')), ev('kick', 'kickoff', '2027-01-14', [{ team: 'Big', players: P('a1', 'b2', 'b3', 'b4', 'b5') }])], at);
  assert.deepEqual(moved.map((t) => [t.team, t.players.length]), [['Big', 5], ['Low', 4]]);
});

test('an international event keeps the region of the team', () => {
  const out = buildRosters([ev('kick', 'kickoff', '2027-01-14', [{ team: 'A', players: P('a') }]), ev('m', 'masters', '2027-02-20', [{ team: 'A', players: P('b') }], null)], NOW);
  assert.equal(out[0].region, 'EMEA');
  assert.equal(out[0].event, 'm');
});

test('before the season starts the first event still supplies the rosters', () => {
  assert.equal(buildRosters([ev('kick', 'kickoff', '2027-01-14', [{ team: 'A', players: P('a') }])], Date.parse('2026-12-31')).length, 1);
});

test('season data carries rosters, and a roster-only change survives a patch', () => {
  const read = new Map([kick('Pacific'), 'VCT/2027'].map((t) => [t, readPage(t, wiki(t))]));
  read.set('VCT/2027/Champions', { title: 'VCT/2027/Champions', infobox: { name: 'VALORANT Champions 2027' }, participants: [], prizePool: { slots: [], stagePages: [], points: false } });
  read.get(kick('Pacific')).prizePool.slots.push({ from: 1, to: 1, qualifies: ['VCT/2027/Champions'] });
  const a = assemble(buildGraph({ season: 2027, read }), new Map(), { now: Date.parse('2027-01-11') });
  assert.equal(a.rosters.find((r) => r.team === 'T1').players.length, 5);
  assert.ok(a.events.every((e) => e.entrants.every((x) => !('players' in x))));
  const b = structuredClone(a);
  b.rosters[0].players[0] = { id: 'New', name: 'New' };
  assert.deepEqual(applyPatch(a, diffSeason(a, b)), b);
});

test('the reply names its source; no rosters is null', () => {
  const r = rostersReply({ season: 2027, generated: 'g', attribution: 'x', rosters: [{ team: 'A' }], events: [] });
  assert.deepEqual(r, { season: 2027, generated: 'g', attribution: 'x', teams: [{ team: 'A' }] });
  assert.equal(rostersReply({ season: 2027 }), null);
});
