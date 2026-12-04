import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bracketIds, planChanges, sameData, isLive, pagesOf } from '../src/watch.mjs';

const fx = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

test('every bracket id a rendered page links match pages for is found, and each comes from a match-page link', () => {
  const html = fx('VCT_2026_Stage_1_Masters.html');
  const ids = bracketIds(html);
  assert.ok(ids.size > 0);
  for (const id of ids) assert.ok(html.includes(`Match:ID_${id}_R`) || html.includes(`Match:ID ${id} R`));
});

test('an edit maps to the pages showing it and the seasons whose graph it can change', () => {
  const pageSeason = new Map([['VCT/2027/Pacific/Kickoff', '2027'], ['VCT/2027/Pacific/Kickoff/Korea', '2027'], ['VCT/2026/Champions', '2026']]);
  const bracketPage = new Map([['abc123', 'VCT/2027/Pacific/Kickoff/Korea']]);
  const ctx = { pageSeason, bracketPage, seasons: ['2026', '2027'] };
  const one = (c) => planChanges([c], ctx);
  // a result on a match page: only the page showing that bracket, graph untouched
  let r = one({ ns: 130, title: 'Match:ID abc123 R04-M002' });
  assert.deepEqual([...r.pages], ['VCT/2027/Pacific/Kickoff/Korea']); assert.equal(r.rediscover.size, 0);
  // a match page of a bracket the tree doesn't show: nothing
  r = one({ ns: 130, title: 'Match:ID zzz999 R01-M001' });
  assert.equal(r.pages.size + r.rediscover.size, 0);
  // an edit to a page the tree renders: that page, and its season is read again
  r = one({ ns: 0, title: 'VCT/2026/Champions' });
  assert.deepEqual([...r.pages], ['VCT/2026/Champions']); assert.deepEqual([...r.rediscover], ['2026']);
  // a new page under a season: that season is read again
  r = one({ ns: 0, title: 'VCT/2027/EMEA/Cup 1' });
  assert.equal(r.pages.size, 0); assert.deepEqual([...r.rediscover], ['2027']);
  // pages elsewhere on the wiki, and other namespaces: nothing
  for (const c of [{ ns: 0, title: 'Player Transfers/2026/December' }, { ns: 2, title: 'User:X/VCT/2027/Draft' }, { ns: 0, title: 'VCT/20270' }]) {
    r = one(c); assert.equal(r.pages.size + r.rediscover.size, 0, c.title);
  }
});

test('data counts as changed for anything but its generation time', () => {
  const a = { generated: '1', events: [{ id: 'x', winner: null }] };
  assert.ok(sameData(a, { ...a, generated: '2' }));
  assert.ok(!sameData(a, { generated: '1', events: [{ id: 'x', winner: 'T1' }] }));
  assert.ok(!sameData(null, a));
});

test('an event is live from a day before it starts to three days after it ends', () => {
  const ev = { sdate: '2026-03-10', edate: '2026-03-20' };
  const at = (s) => isLive(ev, Date.parse(s));
  assert.ok(!at('2026-03-08T23:00:00Z') && at('2026-03-09T01:00:00Z') && at('2026-03-15T00:00:00Z') && at('2026-03-22T23:00:00Z') && !at('2026-03-23T01:00:00Z'));
  assert.ok(!isLive({ sdate: null, edate: null }, Date.now()));
});

test('each page a season renders is listed once, keeping the revision when one listing knows it', () => {
  const graph = { events: [
    { page: 'A', revid: 1, exists: true, external: false, stagePages: ['A/Groups', 'B'] },
    { page: 'B', revid: 2, exists: true, external: false, stagePages: ['A/Groups'] },
    { page: 'X', revid: 3, exists: true, external: true, stagePages: [] },
    { page: 'P', revid: null, exists: false, external: false, stagePages: [] },
  ] };
  const pages = pagesOf(graph);
  assert.deepEqual([...pages.keys()].sort(), ['A', 'A/Groups', 'B']);
  assert.equal(pages.get('B').revid, 2);
  assert.equal(pages.get('A/Groups').revid, null);
});
