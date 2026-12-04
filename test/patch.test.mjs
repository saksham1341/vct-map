import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { diffSeason, applyPatch } from '../site/patch.js';

const real = JSON.parse(fs.readFileSync(new URL('../site/data/2026.json', import.meta.url), 'utf8'));
function rng(seed) { return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31); }

// random edits of the kinds the season sees: a result, a new event, a removed event, a reorder, a season-level field
let made = 0;
function mutate(data, r) {
  const d = structuredClone(data);
  d.generated = new Date(Date.parse(d.generated) + 6e4).toISOString();
  const n = 1 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const k = Math.floor(r() * 5), j = Math.floor(r() * d.events.length);
    if (k === 0) d.events[j] = { ...d.events[j], winner: 'Team ' + Math.floor(r() * 99), status: 'done' };
    else if (k === 1) d.events.splice(j, 0, { ...d.events[j], id: d.events[j].id + '/New ' + made++ });
    else if (k === 2 && d.events.length > 2) d.events.splice(j, 1);
    else if (k === 3) d.events.reverse();
    else d.sources = [...(d.sources || []), ['note ' + i, 'https://example.org/' + i]];
  }
  return d;
}

test('a patch turns the old snapshot into exactly the new one', () => {
  const r = rng(5);
  let cur = real;
  for (let i = 0; i < 120; i++) {
    const next = mutate(cur, r);
    const p = diffSeason(cur, next);
    if (!p) { assert.deepEqual({ ...next, generated: null }, { ...cur, generated: null }); cur = next; continue; } // edits that cancel out
    assert.deepEqual(applyPatch(cur, p), next);
    assert.deepEqual(cur, i ? cur : real); // input untouched
    cur = next;
  }
});

test('a patch carries only the events that changed', () => {
  const next = structuredClone(real);
  next.events[3] = { ...next.events[3], winner: 'Someone' };
  next.generated = 'later';
  const p = diffSeason(real, next);
  assert.deepEqual(Object.keys(p.events), [real.events[3].id]);
  assert.equal(p.order, undefined);
});

test('no patch when only the generation time changed', () => {
  assert.equal(diffSeason(real, { ...real, generated: 'later' }), null);
});

test('from nothing, a patch is the whole season', () => {
  const p = diffSeason(null, real);
  assert.deepEqual(applyPatch({ events: [] }, p), real);
});
