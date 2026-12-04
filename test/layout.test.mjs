import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutSeason, K } from '../site/layout.js';

// seeded random season: chains of events per region feeding global events, with random fan-in
function rng(seed) { return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31); }
function randomSeason(seed) {
  const r = rng(seed);
  const regions = ['Americas', 'EMEA', 'Pacific', 'China', null];
  const events = [], edges = [];
  const day = (n) => new Date(Date.UTC(2030, 0, 1) + n * 864e5).toISOString().slice(0, 10);
  let id = 0;
  const mk = (region, kind, s, len) => { const e = { id: `e${id++}`, short: `E${id}`, region, kind, sdate: day(s), edate: day(s + len), external: false, entrants: [], places: [], stages: [], points: null }; events.push(e); return e; };
  let t = 0, prev = [];
  for (let phase = 0; phase < 4; phase++) {
    const regional = ['Americas', 'EMEA', 'Pacific', 'China'].map((reg) => mk(reg, phase % 2 ? 'stage' : 'qualifier', t + Math.floor(r() * 5), 10 + Math.floor(r() * 10)));
    for (const e of regional) {
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) { const src = prev[Math.floor(r() * prev.length)]; if (!src) break; edges.push({ from: src.id, place: i + 1, to: e.id, kind: 'qual' }); e.entrants.push({ team: null, label: 'x', from: { event: src.id, place: i + 1 } }); }
      for (let i = 0; i < 4 + Math.floor(r() * 8); i++) e.entrants.push({ team: `T${i}`, label: 'x', from: null, invite: true });
    }
    t += 30;
    const g = mk(null, 'masters', t, 12);
    regional.forEach((e) => { edges.push({ from: e.id, place: 1, to: g.id, kind: 'qual' }); e.places.push({ place: 1, team: null, qualifies: [g.id] }); g.entrants.push({ team: null, label: 'x', from: { event: e.id, place: 1 } }); });
    t += 20; prev = [...regional, g];
  }
  return { events, edges };
}

const DAY = 864e5;
const ms = (d) => Date.parse(d + 'T00:00:00Z');
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('every dated event starts at its start date and is at least as wide as its date range, in both modes', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const s = randomSeason(seed);
    for (const mode of ['detail', 'overview']) {
      const lay = layoutSeason(s, { mode });
      for (const n of lay.nodes.filter((n) => n.ev && !n.ev.external)) {
        assert.ok(Math.abs(n.x - lay.scale.xOf(ms(n.ev.sdate))) < 1e-6, `seed ${seed} ${mode}: ${n.id} x`);
        assert.ok(n.w + 1e-6 >= (ms(n.ev.edate) + DAY - ms(n.ev.sdate)) / DAY * lay.scale.ppd, `seed ${seed} ${mode}: ${n.id} width`);
        assert.ok(Math.abs(n.span.x1 - lay.scale.xOf(ms(n.ev.edate) + DAY)) < 1e-6, `${n.id} span end`);
      }
    }
  }
});

test('no two boxes overlap, on random seasons in both modes', () => {
  for (let seed = 1; seed <= 25; seed++) for (const mode of ['detail', 'overview']) {
    const n = layoutSeason(randomSeason(seed), { mode }).nodes;
    for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) assert.ok(!overlaps(n[i], n[j]), `seed ${seed} ${mode}: ${n[i].id} overlaps ${n[j].id}`);
  }
});

test('qualification links land on the entrant row that names their source', () => {
  const lay = layoutSeason(randomSeason(7));
  for (const l of lay.links.filter((l) => l.drow)) assert.equal(l.drow.from.event, l.edge.from);
});

test('the time scale is linear and its month ticks are in order', () => {
  const lay = layoutSeason(randomSeason(3));
  const { months, xOf, ppd } = lay.scale;
  for (let i = 1; i < months.length; i++) {
    assert.ok(months[i].x > months[i - 1].x);
    assert.ok(Math.abs(months[i].x - months[i - 1].x - (months[i].t - months[i - 1].t) / DAY * ppd) < 1e-6);
  }
  assert.ok(Math.abs(xOf(months[0].t + 10 * DAY) - months[0].x - 10 * ppd) < 1e-6);
});
