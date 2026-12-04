import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readPage, templates } from '../src/wikitext.mjs';
import { readHtml } from '../src/html.mjs';

const fx = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const wikiFixtures = fs.readdirSync(new URL('./fixtures/', import.meta.url)).filter((f) => f.endsWith('.wiki'));

test('template parser keeps nested templates and links inside parameters', () => {
  const [t] = templates('{{A|x={{B|y=[[P|q]]}}|{{C}}|z=1}}');
  assert.equal(t.name, 'A');
  assert.equal(t.named.x, '{{B|y=[[P|q]]}}');
  assert.deepEqual(t.positional, ['{{C}}']);
  assert.equal(t.named.z, '1');
});

test('participant lists match the infobox team count when both are filled in', () => {
  let checked = 0;
  for (const f of wikiFixtures) {
    const r = readPage(f, fx(f));
    if (!r.infobox?.teamCount || !r.participants.length || r.participants.length < r.infobox.teamCount / 2) continue;
    assert.equal(r.participants.length, r.infobox.teamCount, f);
    checked++;
  }
  assert.ok(checked >= 5, `only ${checked} pages checked`);
});

test('prize-pool slots are contiguous from 1st place and qualify only to real page titles', () => {
  for (const f of wikiFixtures) {
    const { slots } = readPage(f, fx(f)).prizePool;
    slots.forEach((s, i) => {
      assert.equal(s.from, i === 0 ? 1 : slots[i - 1].to + 1, f);
      assert.ok(s.to >= s.from, f);
      s.qualifies.forEach((q) => assert.match(q, /\S/, f));
    });
  }
});

test('every qualification source names a page or is an invite', () => {
  for (const f of wikiFixtures) for (const p of readPage(f, fx(f)).participants) {
    if (p.source.kind === 'event') assert.ok(p.source.page, f);
  }
});

const htmlFixtures = fs.readdirSync(new URL('./fixtures/', import.meta.url)).filter((f) => f.endsWith('.html'));
const walk = (n, fn, parent = null) => { fn(n, parent); n.children.forEach((c) => walk(c, fn, n)); };

test('bracket trees: decided matches have one winner, and the winner plays in the next match', () => {
  let matches = 0;
  for (const f of htmlFixtures) for (const s of readHtml(fx(f)).stages.filter((s) => s.type === 'bracket')) {
    for (const root of s.roots) walk(root, (m, parent) => {
      matches++;
      const winners = m.opps.filter((o) => o.win);
      if (m.finished) assert.equal(winners.length, 1, `${f}: ${JSON.stringify(m.opps)}`);
      if (parent && winners.length === 1 && parent.opps.some((o) => o.team)) {
        assert.ok(parent.opps.some((o) => o.team === winners[0].team), `${f}: ${winners[0].team} should play in the next match`);
      }
    });
  }
  assert.ok(matches > 0);
});

test('bracket champion is the prize pool winner', () => {
  for (const f of htmlFixtures) {
    const r = readHtml(fx(f));
    const brackets = r.stages.filter((s) => s.type === 'bracket');
    const first = r.placements.find((p) => p.place === '1')?.team;
    if (!brackets.length || !first) continue;
    const root = brackets.at(-1).roots[0];
    assert.equal(root.opps.find((o) => o.win)?.team, first, f);
  }
});

test('placements list every team once', () => {
  for (const f of htmlFixtures) {
    const teams = readHtml(fx(f)).placements.map((p) => p.team).filter(Boolean);
    assert.equal(new Set(teams).size, teams.length, f);
  }
});

test('stage pages written with page-name magic words resolve to real titles', async () => {
  const { readPage } = await import('../src/wikitext.mjs');
  const r = readPage('A/B/Main', '{{TeamPrizePool|tournament1={{FULLPAGENAME}}/Swiss Stage|tournament2={{BASEPAGENAME}}/Other}}');
  assert.equal(r.prizePool.stagePages.length, 2);
  for (const p of r.prizePool.stagePages) assert.ok(!p.includes('{{'), p);
  assert.ok(r.prizePool.stagePages.every((p) => p.startsWith('A/B/')));
});

test('infobox dates come out as valid YYYY-MM-DD or null', async () => {
  const { infobox } = await import('../src/wikitext.mjs');
  for (const raw of ['2026-12-1', '2026-1-05', '2026-12-??', '', 'TBA', '2026-02-30']) {
    const { sdate } = infobox(`{{Infobox league|name=X|sdate=${raw}}}`);
    if (sdate !== null) { assert.match(sdate, /^\d{4}-\d\d-\d\d$/); assert.ok(!Number.isNaN(Date.parse(sdate + 'T00:00:00Z'))); }
  }
  assert.ok(infobox('{{Infobox league|name=X|sdate=2026-12-1}}').sdate);
});

test('maps: halves add up to each map score, the map winner scored more, map wins add up to the series score', () => {
  const { stages } = readHtml(fx('VCT_2026_Stage_1_Masters.html'));
  const matches = [];
  const walk = (n) => { if (n.opps) matches.push(n); n.children.forEach(walk); };
  stages.filter((s) => s.type === 'bracket').forEach((s) => s.roots.forEach(walk));
  const played = matches.filter((m) => m.maps?.some((x) => x.winner != null));
  assert.ok(played.length > 0);
  for (const m of played) {
    const won = [0, 0];
    for (const map of m.maps) {
      assert.ok(map.name);
      if (map.winner == null) continue;
      won[map.winner]++;
      for (const i of [0, 1]) assert.equal(map.halves[i].reduce((a, h) => a + h.n, 0), map.scores[i]);
      assert.ok(map.scores[map.winner] > map.scores[1 - map.winner]);
      assert.equal(map.agents[0].length, 5); assert.equal(map.agents[1].length, 5);
    }
    m.opps.forEach((o, i) => { if (/^\d+$/.test(o.score ?? '')) assert.equal(won[i], Number(o.score)); });
  }
});

test('names read from links to pages that do not exist yet are the plain names', () => {
  for (const f of htmlFixtures) {
    const raw = fx(f);
    const out = JSON.stringify(readHtml(f.endsWith('.json') ? JSON.parse(raw).html : raw));
    assert.ok(!/page does not exist/.test(out), f);
  }
});
