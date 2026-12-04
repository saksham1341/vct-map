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

test('every link runs left to right and no two cards overlap, on random seasons', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const lay = layoutSeason(randomSeason(seed));
    for (const l of lay.links) assert.ok(l.a.x < l.b.x, `seed ${seed}: link ${l.edge.from}->${l.edge.to} goes backwards`);
    const n = lay.nodes;
    for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) {
      const a = n[i], b = n[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!overlap, `seed ${seed}: ${a.ev.id} overlaps ${b.ev.id}`);
    }
  }
});

test('qualification links land on the entrant row that names their source', () => {
  const lay = layoutSeason(randomSeason(7));
  for (const l of lay.links.filter((l) => l.drow)) assert.equal(l.drow.from.event, l.edge.from);
});

test('an event that starts after a main event ends is placed to its right', () => {
  const s = randomSeason(3);
  const lay = layoutSeason(s);
  const node = new Map(lay.nodes.map((n) => [n.ev.id, n]));
  for (const a of s.events) for (const b of s.events) {
    if (['stage', 'masters'].includes(a.kind) && a.edate < b.sdate) assert.ok(node.get(a.id).x < node.get(b.id).x, `${a.id} before ${b.id}`);
  }
});

test('an event starting more than a week after another ends is never placed left of it', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const s = randomSeason(seed);
    const lay = layoutSeason(s);
    const node = new Map(lay.nodes.map((n) => [n.ev.id, n]));
    for (const a of s.events) for (const b of s.events) {
      if (Date.parse(a.edate) + 7 * 864e5 < Date.parse(b.sdate)) assert.ok(node.get(a.id).x < node.get(b.id).x, `seed ${seed}: ${a.id} before ${b.id}`);
    }
  }
});
