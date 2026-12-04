import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layoutSeason } from '../site/layout.js';
import { foldAll } from './fold.mjs';
import { asOf, teamSeason, scorePicks, allMatches, matchKey, slotNames, seasonSpan } from '../site/season-view.js';

// real season output as an oracle-free input: invariants only, no literals about its contents
const season = JSON.parse(readFileSync(new URL('../site/data/2025.json', import.meta.url)));

test('overview: every event sits in exactly one tile and tiles never overlap', () => {
  const lay = layoutSeason(season);
  const count = new Map();
  for (const n of lay.nodes) for (const ev of n.members || [n.ev]) count.set(ev.id, (count.get(ev.id) || 0) + 1);
  for (const ev of season.events) assert.equal(count.get(ev.id), 1, ev.id);
  const n = lay.nodes;
  for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) {
    const a = n[i], b = n[j];
    assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), `${a.id} overlaps ${b.id}`);
  }
});

test('every event unfolded to its stages (and every match to its maps) still has no overlaps', () => {
  const maps = new Set(allMatches(season).map(({ ev, si, path }) => matchKey(ev.id, si, path)));
  const lay = layoutSeason(season, { fold: foldAll(season, 2), maps });
  assert.ok(lay.nodes.some((n) => n.blocks?.some((b) => b.lay.matches?.some((m) => m.open))));
  const boxes = lay.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h }));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), `${a.id} overlaps ${b.id}`);
  }
});

test('asOf: nothing decided after t, and the end of the season reproduces the final results', () => {
  const { start, end } = seasonSpan(season);
  for (const t of [start, (start + end) / 2, end - 864e5 * 20]) {
    const v = asOf(season, t);
    for (const { m } of allMatches(v)) if (m.time && m.time > t) assert.ok(!m.opps.some((o) => o.win || o.score != null));
    for (const ev of v.events) if (!ev.external && ev.sdate && Date.parse(ev.sdate) > t) { assert.equal(ev.winner, null); assert.equal(ev.status, 'upcoming'); }
  }
  const last = asOf(season, end + 864e5 * 30);
  for (const ev of season.events) assert.equal(last.events.find((e) => e.id === ev.id).winner, ev.winner);
});

test('teamSeason: totals are the sum of its events and events are in date order', () => {
  const champ = season.events.find((e) => e.kind === 'champions').winner;
  const s = teamSeason(season, champ);
  assert.ok(s.champion);
  const nonPoints = s.events.filter((e) => e.kind !== 'points');
  assert.equal(s.w, nonPoints.reduce((a, e) => a + e.w, 0));
  assert.equal(s.l, nonPoints.reduce((a, e) => a + e.l, 0));
  const dates = s.events.map((e) => e.sdate || 'z');
  assert.deepEqual(dates, [...dates].sort());
});

test('pick scoring: picking every real winner is all right, picking every loser is all wrong', () => {
  const decided = allMatches(season).filter(({ m }) => m.opps.some((o) => o.win) && m.opps.every((o) => o.team));
  const good = {}, bad = {};
  for (const { ev, si, path, m } of decided) {
    good[matchKey(ev.id, si, path)] = m.opps.find((o) => o.win).team;
    bad[matchKey(ev.id, si, path)] = m.opps.find((o) => !o.win).team;
  }
  assert.deepEqual(scorePicks(season, good), { made: decided.length, right: decided.length, wrong: 0 });
  assert.deepEqual(scorePicks(season, bad), { made: decided.length, right: 0, wrong: decided.length });
});

test('slotNames: an empty slot is filled with the pick made in the match feeding it', () => {
  const m = { opps: [{ team: null, label: null }, { team: 'B' }], children: [{ opps: [{ team: 'X' }, { team: 'Y' }], children: [] }] };
  const r = slotNames(m, '0', (p) => (p === '0.0' ? 'Y' : null));
  assert.deepEqual(r, { names: ['Y', 'B'], picked: [true, false] });
});

test('road to the title: each step names the event where the team won the slot used in the next step', async () => {
  const { roadTo } = await import('../site/season-view.js');
  for (const file of ['2025', '2026']) {
    const d = JSON.parse(readFileSync(new URL(`../site/data/${file}.json`, import.meta.url)));
    const final = d.events.find((e) => e.kind === 'champions');
    const road = roadTo(d, final.winner, final.id);
    assert.equal(road.at(-1).id, final.id);
    for (let i = 1; i < road.length; i++) {
      const slot = d.events.find((e) => e.id === road[i].id).entrants.find((x) => x.team === final.winner);
      assert.equal(slot.from.event, road[i - 1].id);
    }
  }
});

test('an overall table that repeats its groups is not counted twice', async () => {
  const { teamSeason } = await import('../site/season-view.js');
  const g1 = { type: 'standings', rows: [{ team: 'A', record: '3 - 1' }, { team: 'B', record: '1 - 3' }] };
  const g2 = { type: 'standings', rows: [{ team: 'C', record: '2 - 2' }, { team: 'D', record: '2 - 2' }] };
  const overall = { type: 'standings', rows: [...g1.rows, ...g2.rows] };
  const ev = { id: 'e', short: 'E', kind: 'stage', sdate: '2030-01-01', entrants: [{ team: 'A' }], placements: [], places: [], stages: [g1, g2, overall] };
  const s = teamSeason({ events: [ev], edges: [] }, 'A');
  assert.deepEqual([s.w, s.l], [3, 1]);
});

test('unfolding an event stretches the timeline so its card, stages and team paths fit inside its own dates', () => {
  const day = 864e5, ms = (d) => Date.parse(d + 'T00:00:00Z');
  const regional = season.events.filter((e) => e.region != null && !e.external && e.stages.length && e.sdate);
  for (const ev of regional.slice(0, 4)) {
    const lay = layoutSeason(season, { fold: new Map([[ev.id, 2]]) });
    const n = lay.nodes.find((x) => x.id === ev.id);
    const x1 = lay.scale.xOf(ms(ev.edate) + day);
    assert.ok(Math.abs(n.x - lay.scale.xOf(ms(ev.sdate))) < 1e-6);
    assert.ok(n.x + n.w <= x1 + 1e-6, `${ev.id} overflows its dates`);
    for (const b of n.blocks) assert.ok(b.x >= n.x && b.x + b.lay.w <= n.x + n.w && b.y >= n.y && b.y + b.lay.h <= n.y + n.h + 1e-6, `${ev.id}: stage outside card`);
    for (const l of lay.links.filter((l) => l.inner && l.from === ev.id)) for (const p of [l.a, l.b]) assert.ok(p.x >= n.x - 1e-6 && p.x <= n.x + n.w + 1e-6, `${ev.id}: path leaves card`);
    for (const g of lay.scale.segs) assert.ok(g.ppd >= lay.scale.ppd);
  }
});
