// Extract tournament structure from Liquipedia's rendered HTML (action=parse output).
// Brackets come out as trees: each match lists the matches that feed it, exactly as Liquipedia nests them,
// so any bracket shape (single/double/triple elimination, odd custom templates) is handled without format knowledge.
import { parse } from 'node-html-parser';

const cls = (el) => (el?.getAttribute?.('class') || '').replace(/&#95;/g, '_');
const has = (el, c) => cls(el).split(/\s+/).includes(c);
const kids = (el, c) => (el?.childNodes || []).filter((n) => n.nodeType === 1 && (!c || has(n, c)));
const kid = (el, c) => kids(el, c)[0] || null;
const text = (el) => (el ? el.text.replace(/\s+/g, ' ').trim() : '');
const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&#160;|&nbsp;/g, ' ');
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
  return { opps, time: ts ? ts * 1000 : null, bestOf: bo ? Number(bo) : null, finished };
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
  return { stages, placements, points };
}

function closestStandings(table) {
  let p = table.parentNode;
  for (let i = 0; i < 4 && p; i++, p = p.parentNode) if (/standings|group-table/.test(cls(p))) return true;
  return false;
}
