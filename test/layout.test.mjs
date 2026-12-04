import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutSeason, bracketLayout, K, tileText, wrapLines } from '../site/layout.js';

import { foldAll } from './fold.mjs';
const STATES = { tiles: () => new Map(), cards: (d) => foldAll(d, 1) };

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

test('every dated event starts at its start date and is at least as wide as its date range, folded or not', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const s = randomSeason(seed);
    for (const [mode, fold] of Object.entries(STATES)) {
      const lay = layoutSeason(s, { fold: fold(s) });
      for (const n of lay.nodes.filter((n) => n.ev && !n.ev.external)) {
        assert.ok(Math.abs(n.x - lay.scale.xOf(ms(n.ev.sdate))) < 1e-6, `seed ${seed} ${mode}: ${n.id} x`);
        assert.ok(n.w + 1e-6 >= (ms(n.ev.edate) + DAY - ms(n.ev.sdate)) / DAY * lay.scale.ppd, `seed ${seed} ${mode}: ${n.id} width`);
        assert.ok(Math.abs(n.span.x1 - lay.scale.xOf(ms(n.ev.edate) + DAY)) < 1e-6, `${n.id} span end`);
      }
    }
  }
});

test('no two boxes overlap, on random seasons and random fold states', () => {
  for (let seed = 1; seed <= 25; seed++) for (const mode of ['tiles', 'cards', 'mixed']) {
    const s = randomSeason(seed), r = rng(seed * 7);
    const fold = mode === 'mixed' ? new Map(s.events.map((e) => [e.id, Math.floor(r() * 3)])) : STATES[mode](s);
    const n = layoutSeason(s, { fold }).nodes;
    for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) assert.ok(!overlaps(n[i], n[j]), `seed ${seed} ${mode}: ${n[i].id} overlaps ${n[j].id}`);
  }
});

test('qualification links land on the entrant row that names their source', () => {
  const s = randomSeason(7);
  const lay = layoutSeason(s, { fold: foldAll(s, 1) });
  assert.ok(lay.links.some((l) => l.drow));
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

test('every edge between two different boxes is carried by exactly one link, whatever is folded', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const s = randomSeason(seed), r = rng(seed);
    const lay = layoutSeason(s, { fold: new Map(s.events.map((e) => [e.id, Math.floor(r() * 2)])) });
    const boxOf = new Map(); for (const n of lay.nodes) for (const ev of n.members || [n.ev]) boxOf.set(ev.id, n.id);
    const crossing = s.edges.filter((e) => boxOf.get(e.from) !== boxOf.get(e.to)).length;
    assert.equal(lay.links.filter((l) => !l.inner).reduce((a, l) => a + l.count, 0), crossing);
    for (const l of lay.links.filter((l) => !l.inner)) { assert.equal(boxOf.get(l.edge.from), l.from); assert.equal(boxOf.get(l.edge.to), l.to); }
  }
});

test('unfolded matches grow by their maps and never overlap another match in their column', () => {
  const map = { name: 'M', scores: [13, 5], halves: [[], []], agents: [[], []], winner: 0 };
  const leaf = (k) => ({ opps: [{}, {}], maps: Array.from({ length: k }, () => map), children: [] });
  const stage = { type: 'bracket', roots: [{ opps: [{}, {}], maps: [map, map, map], children: [{ opps: [{}, {}], maps: [map], children: [leaf(3), leaf(5)] }, { opps: [{}, {}], children: [leaf(2), leaf(1)] }] }] };
  const shut = bracketLayout(stage);
  for (const pick of [() => true, (p) => p.length % 2 === 1, (p) => p.endsWith('.0')]) {
    const lay = bracketLayout(stage, pick);
    for (const m of lay.matches) {
      assert.equal(m.h, K.MROW * 2 + (m.open ? K.MAPTOP + m.node.maps.length * K.MAPH : 0));
      assert.equal(m.open, Boolean(m.node.maps?.length) && pick(m.path));
      assert.ok(m.y + m.h <= lay.h);
    }
    for (const a of lay.matches) for (const b of lay.matches) if (a !== b && a.x === b.x) assert.ok(a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.path} overlaps ${b.path}`);
  }
  // nothing open: every match keeps the height of a closed match
  for (const m of shut.matches) assert.equal(m.h, K.MROW * 2);
});

test('wrapping keeps every character: lines rejoin to the input and none is longer than the limit', () => {
  const r = rng(7);
  for (let i = 0; i < 300; i++) {
    const words = Array.from({ length: 1 + Math.floor(r() * 8) }, () => 'x'.repeat(1 + Math.floor(r() * 30)));
    const max = 4 + Math.floor(r() * 20);
    const lines = wrapLines(words.join(' '), max);
    assert.ok(lines.every((l) => l.length <= max));
    assert.equal(lines.join(' ').replace(/- /g, ''), words.join(' '));
  }
});

test('a folded tile shows its whole text: lines go down the tile and all fit above its bottom edge', () => {
  const r = rng(11);
  const word = () => 'W'.repeat(2 + Math.floor(r() * 14));
  for (let i = 0; i < 200; i++) {
    const ev = { short: Array.from({ length: 1 + Math.floor(r() * 5) }, word).join(' '), sdate: '2026-02-28', edate: '2026-03-15', city: word(), winner: Array.from({ length: 1 + Math.floor(r() * 4) }, word).join(' '), places: [], kind: 'regional' };
    const global = r() < 0.5, w = K.TW + Math.floor(r() * 300);
    const { lines, h } = tileText(ev, global, w);
    assert.ok(lines.every((l, j) => j === 0 || l.y > lines[j - 1].y));
    assert.ok(lines.at(-1).y < h);
    const winner = lines.filter((l) => l.role === 'winner').map((l) => l.text).join(' ').replace(/- /g, '');
    assert.equal(winner, `★ ${ev.winner}`);
  }
});
