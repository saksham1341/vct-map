import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readPage } from '../src/wikitext.mjs';
import { buildGraph } from '../src/season.mjs';

const pages = ['VCT/2025/Champions', 'VCT/2025/Stage 1/Masters', 'VCT/2025/Stage 2/Masters', 'VCT/2025/Americas League/Kickoff',
  'VCT/2025/Americas League/Stage 1', 'VCT/2025/Americas League/Stage 2', 'VCT/2025/China League/Stage 2', 'VCT/2025/Championship Points/Americas'];
const file = (t) => new URL(`./fixtures/${t.replace(/[^A-Za-z0-9]+/g, '_')}.wiki`, import.meta.url);
const read = new Map(pages.map((t) => [t, readPage(t, fs.readFileSync(file(t), 'utf8'))]));
const g = buildGraph({ season: 2025, read });
const byId = new Map(g.events.map((e) => [e.id, e]));

test('the season final is kept and everything kept feeds it', () => {
  const final = g.events.find((e) => e.kind === 'champions');
  assert.ok(final);
  const reach = new Set([final.id]);
  let grew = true;
  while (grew) { grew = false; for (const e of g.edges) if (reach.has(e.to) && !reach.has(e.from)) { reach.add(e.from); grew = true; } }
  for (const e of g.events) assert.ok(reach.has(e.id), `${e.id} does not lead to the final`);
});

test('every placed qualification link has a matching entrant on the target', () => {
  for (const e of g.edges.filter((e) => e.kind === 'qual' && e.place != null)) {
    const t = byId.get(e.to);
    if (t.external) continue;
    assert.ok(t.entrants.some((x) => x.source.event === e.from && x.source.place === e.place), `${e.from} #${e.place} -> ${e.to}`);
  }
});

test('pages from other seasons are leaves: no entrants and no points links', () => {
  for (const e of g.events.filter((e) => e.external)) {
    assert.equal(e.entrants.length, 0, e.id);
    assert.ok(!g.edges.some((x) => x.from === e.id && x.kind === 'points'), e.id);
  }
});

test('every link connects two kept events', () => {
  for (const e of g.edges) assert.ok(byId.has(e.from) && byId.has(e.to), `${e.from} -> ${e.to}`);
});
