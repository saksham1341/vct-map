// Extract tournament structure from Liquipedia's rendered HTML (action=parse output).
// Brackets come out as trees: each match lists the matches that feed it, exactly as Liquipedia nests them,
// so any bracket shape (single/double/triple elimination, odd custom templates) is handled without format knowledge.
import { parse } from 'node-html-parser';
import { matchOf } from './matches.mjs';

const cls = (el) => (el?.getAttribute?.('class') || '').replace(/&#95;/g, '_');
const has = (el, c) => cls(el).split(/\s+/).includes(c);
const kids = (el, c) => (el?.childNodes || []).filter((n) => n.nodeType === 1 && (!c || has(n, c)));
const kid = (el, c) => kids(el, c)[0] || null;
const text = (el) => (el ? el.text.replace(/\s+/g, ' ').trim() : '');
// a link to a page that doesn't exist yet (a "red link") has the wiki's note appended to its title: not part of the name
const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&#160;|&nbsp;/g, ' ').replace(/\s*\(page does not exist\)$/, '');
const isTbd = (s) => !s || /^(tbd|tba|bye|definitely not tbd)$/i.test(s.trim());

function walkFind(el, pred, out = []) {
  for (const n of el.childNodes || []) {
    if (n.nodeType !== 1) continue;
    if (pred(n)) out.push(n); else walkFind(n, pred, out);
  }
  return out;
}

function teamOf(el) {
  if (!el) return null;
  const aria = decode(el.getAttribute?.('aria-label'));
  if (!isTbd(aria)) return aria;
  const hl = el.querySelector?.('[data-highlighting-class]')?.getAttribute('data-highlighting-class');
  if (hl && !isTbd(hl)) return decode(hl);
  const name = el.querySelector('.team-name') || el.querySelector('.team-template-text a') || el.querySelector('.name a') || el.querySelector('.name');
  const t = decode(text(name));
  return isTbd(t) ? null : t;
}

/**
 * The maps of a match, from its popup: map name, each side's score, its half scores in play order (attack/defense,
 * overtime halves when played), its five agents, and who won the map. Unplayed maps keep their name with null scores.
 */
export function parseMaps(m) {
  const popup = m.querySelector('.brkts-popup');
  if (!popup) return [];
  const maps = [];
  for (const row of popup.querySelectorAll('.brkts-popup-body-grid-row')) {
    const thumbs = row.querySelectorAll('.brkts-popup-body-element-thumbs');
    const inThumbs = new Set(thumbs.flatMap((t) => t.querySelectorAll('a')));
    const nameLink = row.querySelectorAll('a').find((a) => !inThumbs.has(a));
    const name = decode(text(nameLink)) || null;
    if (!name) continue;
    const sides = row.querySelectorAll('.brkts-popup-body-detailed-scores-container').map((c) => {
      const main = text(c.querySelector('.brkts-popup-body-detailed-scores-main-score').childNodes[0] ? c.querySelector('.brkts-popup-body-detailed-scores-main-score') : null).match(/^\d+/);
      const halves = c.querySelectorAll('.brkts-popup-body-detailed-score').map((h) => ({ side: /color-atk/.test(cls(h)) ? 'atk' : 'def', n: text(h) })).filter((h) => /^\d+$/.test(h.n)).map((h) => ({ side: h.side, n: Number(h.n) }));
      return { score: main ? Number(main[0]) : null, halves };
    });
    const labels = row.querySelectorAll('.generic-label').map((l) => l.getAttribute('data-label-type'));
    const agents = thumbs.map((t) => t.querySelectorAll('a').map((a) => decode(a.getAttribute('title'))).filter(Boolean));
    const winner = labels[0] === 'result-win' ? 0 : labels.at(-1) === 'result-win' ? 1 : null;
    maps.push({ name, scores: [sides[0]?.score ?? null, sides[1]?.score ?? null], halves: [sides[0]?.halves || [], sides[1]?.halves || []], agents: [agents[0] || [], agents[1] || []], winner });
  }
  return maps;
}

function parseMatch(m) {
  const opps = kids(m).filter((n) => has(n, 'brkts-opponent-entry')).map((o) => {
    const left = kid(o, 'brkts-opponent-entry-left');
    const scoreEl = o.querySelector('.brkts-opponent-score-inner');
    const s = text(scoreEl);
    return { team: teamOf(o), score: s === '' ? null : s, win: has(left, 'brkts-opponent-win') };
  });
  const timer = m.querySelector('.timer-object');
  const ts = Number(timer?.getAttribute('data-timestamp')) || null;
  const bo = (text(m.querySelector('.match-info-header-scoreholder-lower')).match(/Bo(\d+)/) || [])[1];
  const finished = timer?.getAttribute('data-finished') === 'finished' || opps.some((o) => o.win);
  const maps = parseMaps(m);
  return { opps, time: ts ? ts * 1000 : null, bestOf: bo ? Number(bo) : null, finished, ...(maps.length ? { maps } : {}) };
}

/** brkts-round-body -> match node {match, children:[...]} (children = matches feeding this one). */
function parseRoundBody(body) {
  const center = kid(body, 'brkts-round-center');
  const lower = kid(body, 'brkts-round-lower');
  const children = lower ? kids(lower, 'brkts-round-body').flatMap((b) => { const n = parseRoundBody(b); return n ? (n.opps ? [n] : n.children) : []; }) : [];
  const m = center && center.querySelector('.brkts-match');
  if (!m) return children.length ? { opps: null, children } : null;
  return { ...parseMatch(m), children };
}

function parseBracket(el) {
  const headers = kid(el, 'brkts-round-header');
  const columns = headers ? kids(headers).filter((h) => has(h, 'brkts-header')).map((h) => text(kid(h, null) && h.childNodes[0]) || text(h)) : [];
  const roots = kids(el, 'brkts-round-body').map(parseRoundBody).filter(Boolean);
  return { type: 'bracket', columns, roots };
}

// Liquipedia tables often hold one snapshot per round/stage in toggle areas; the final state is the highest one.
function finalSnapshot(rows) {
  const area = (tr) => Number(tr.getAttribute('data-toggle-area-content')) || 0;
  const max = Math.max(0, ...rows.map(area));
  return rows.filter((tr) => area(tr) === max);
}
const cellText = (c) => text(c).replace(/\u00a0/g, ' ');
function headerIndex(table) {
  const head = [...table.querySelectorAll('tr')].find((tr) => kids(tr).some((c) => /^(TH|TD)$/.test(c.tagName) && /\S/.test(cellText(c))) && /row--head|header/.test(cls(tr) + ' ' + kids(tr).map(cls).join(' ')))
    || [...table.querySelectorAll('tr')].find((tr) => kids(tr).some((c) => c.tagName === 'TH'));
  const cells = head ? kids(head).filter((c) => /^(TH|TD)$/.test(c.tagName)).map(cellText) : [];
  const idx = (re) => cells.findIndex((h) => re.test(h));
  return { head, cells, idx };
}

function parseStandings(table) {
  const { idx, cells } = headerIndex(table);
  const teamIdx = idx(/^(participant|team)/i), recIdx = idx(/^(match|matches|w-l|series)/i);
  const body = finalSnapshot([...table.querySelectorAll('tr')].filter((tr) => /row--body/.test(cls(tr))));
  const rows = [];
  for (const tr of body) {
    const tds = kids(tr).filter((n) => n.tagName === 'TD');
    if (tds.length < 2) continue;
    const team = teamOf(tds[teamIdx] || tds[1]) || tds.map(teamOf).find(Boolean) || null;
    const rank = text(tds[0].querySelector('.label--placement') || tds[0]) || null;
    const record = recIdx >= 0 && tds[recIdx] ? text(tds[recIdx]) : null;
    rows.push({ rank, team, record, status: tr.getAttribute('data-position-status') || null });
  }
  return { type: 'standings', header: cells, rows };
}

function parsePrizePool(table) {
  const places = [];
  let current = null;
  for (const tr of table.querySelectorAll('tr')) {
    if (!/row--body/.test(cls(tr))) continue;
    const placeCell = tr.querySelector('.prizepooltable-place');
    if (placeCell) current = text(placeCell.querySelector('.prizepooltable-badge') || placeCell).replace(/\s+/g, '');
    const teamCell = tr.querySelector('.prizepooltable-col-team');
    if (!teamCell) continue;
    const a = teamCell.querySelector('.name a') || teamCell.querySelector('.name');
    const team = a ? decode(a.getAttribute('title') || text(a)) : null;
    places.push({ place: current, team: isTbd(team) ? null : team });
  }
  return places;
}

/** Points rankings: a table with a team column and a total column (final snapshot only). */
function parsePointsTable(table) {
  const { idx } = headerIndex(table);
  const totalIdx = idx(/^total|^points$|^pts$/i), teamIdx = idx(/^(team|participant)/i);
  if (totalIdx < 0 || teamIdx < 0) return null;
  const body = finalSnapshot([...table.querySelectorAll('tr')].filter((tr) => kids(tr).filter((n) => n.tagName === 'TD').length > totalIdx));
  const rows = [];
  for (const tr of body) {
    const tds = kids(tr).filter((n) => n.tagName === 'TD');
    const team = teamOf(tds[teamIdx]);
    const raw = text(tds[totalIdx]);
    const num = /\d/.test(raw) ? Number(raw.replace(/[^\d.-]/g, '')) : null;
    const mark = num == null && raw ? raw.replace(/[^A-Za-z]/g, '') || null : null; // e.g. "Q" = already qualified elsewhere
    if (team && (num != null || mark)) {
      const bg = cls(tds[teamIdx]) + ' ' + cls(tr);
      rows.push({ team, points: num, mark, qualified: /\bbg-(seed)?up\b/.test(bg) });
    }
  }
  return rows.length ? rows : null;
}

/**
 * Everything structural on a rendered page, in document order.
 * { stages:[{type:'bracket'|'standings', title, ...}], placements:[{place, team}], points:[{team, points}]|null }
 */
export function readHtml(html) {
  const root = parse(html, { comment: false, blockTextElements: { script: false, style: false } });
  const stages = [];
  let heading = null;
  let placements = [];
  let points = null;
  const visit = (el) => {
    for (const n of el.childNodes || []) {
      if (n.nodeType !== 1) continue;
      const c = cls(n);
      if (/^H[2-4]$/.test(n.tagName)) { heading = text(n).replace(/\[edit\]$/, ''); continue; }
      if (has(n, 'brkts-popup')) continue;
      if (has(n, 'brkts-bracket')) { stages.push({ ...parseBracket(n), title: heading }); continue; }
      if (n.tagName === 'TABLE' && /prizepooltable/.test(c)) { if (!placements.length) placements = parsePrizePool(n); continue; }
      if (n.tagName === 'TABLE' && n.closest && closestStandings(n)) { stages.push({ ...parseStandings(n), title: heading }); continue; }
      if (n.tagName === 'TABLE' && !points) { const p = parsePointsTable(n); if (p && p.length >= 4) { points = p; continue; } }
      visit(n);
    }
  };
  visit(root);
  const matches = new Map(); // brackets and match lists alike
  for (const el of root.querySelectorAll('.brkts-match, .brkts-matchlist-match')) {
    const m = matchOf(el, has(el, 'brkts-match') ? kids(el).filter((n) => has(n, 'brkts-opponent-entry')).map(teamOf) : kids(el, 'brkts-matchlist-opponent').map(teamOf));
    if (m) matches.set(m.id, m);
  }
  return { stages, placements, points, matches: [...matches.values()] };
}

function closestStandings(table) {
  let p = table.parentNode;
  for (let i = 0; i < 4 && p; i++, p = p.parentNode) if (/standings|group-table/.test(cls(p))) return true;
  return false;
}

/** Signed players from a render of several squad tables, one per <div id="sq0">, "sq1", ...: [[{ id, name, role, joined }]]. */
export function readSquads(html, count) {
  const doc = parse(html), squad = (i) => doc.querySelector(`#sq${i}`)?.querySelectorAll('tr').flatMap((tr) => {
    const td = tr.querySelectorAll('td'), a = td[0]?.querySelectorAll('a').find((x) => x.getAttribute('title') && text(x));
    if (!a) return [];
    return [{ id: decode(a.getAttribute('title')), name: decode(text(a)), role: td.length > 3 ? decode(text(td.at(-2))) : '', joined: text(td.at(-1)).match(/^\d{4}(-\d\d)?(-\d\d)?/)?.[0] || '' }];
  }) || [];
  return Array.from({ length: count }, (_, i) => squad(i));
}

/** Who has left each team: one { <page>: <latest leaving date> } per <div id="fm0">, "fm1", ... of the wiki's former squads. */
export function readFormer(html, count) {
  const doc = parse(html);
  return Array.from({ length: count }, (_, i) => {
    const out = {};
    for (const tr of doc.querySelector(`#fm${i}`)?.querySelectorAll('tr') || []) {
      const td = tr.querySelectorAll('td'), a = td[0]?.querySelectorAll('a').find((x) => x.getAttribute('title') && text(x)); if (!a) continue;
      const id = decode(a.getAttribute('title')), dates = td.slice(1).map((x) => text(x).match(/^\d{4}(-\d\d)?(-\d\d)?/)?.[0]).filter(Boolean); // joined, left
      if (dates.length > 1 && dates.at(-1) > (out[id] || '')) out[id] = dates.at(-1);
    }
    return out;
  });
}

/** Teams' short names ("FNC") from the same render, one per <div id="tg0">, "tg1", ...; null where the wiki has none. */
export function readTags(html, count) {
  const doc = parse(html);
  return Array.from({ length: count }, (_, i) => { const t = doc.querySelector(`#tg${i}`)?.querySelectorAll('a').map((a) => decode(text(a))).find(Boolean); return t && /^[\p{L}\p{N}.]{1,5}$/u.test(t) ? t : null; });
}
