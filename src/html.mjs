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
  const aria = decode(el.getAttribute?.('aria-label'));
  if (!isTbd(aria)) return aria;
  const name = el.querySelector('.team-name') || el.querySelector('.name a') || el.querySelector('.name');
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

function parseStandings(table) {
  const rows = [];
  for (const tr of table.querySelectorAll('tr')) {
    if (!/row--body/.test(cls(tr))) continue;
    const tds = kids(tr).filter((n) => n.tagName === 'TD');
    if (tds.length < 2) continue;
    const team = teamOf(tds[1]) || teamOf(tds[0]);
    const rank = text(tds[0].querySelector('.label--placement') || tds[0]) || null;
    const record = tds[2] ? text(tds[2]) : null;
    rows.push({ rank, team, record, status: tr.getAttribute('data-position-status') || null });
  }
  const header = [...table.querySelectorAll('th')].map(text);
  return { type: 'standings', header, rows };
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

/** Points rankings: any table that has a team column and a numeric total. */
function parsePointsTable(table) {
  const head = [...table.querySelectorAll('tr')].find((tr) => tr.querySelectorAll('th').length > 2);
  if (!head) return null;
  const ths = head.querySelectorAll('th').map(text);
  const totalIdx = ths.findIndex((h) => /^(total|points|pts)/i.test(h));
  if (totalIdx < 0) return null;
  const rows = [];
  for (const tr of table.querySelectorAll('tr')) {
    const tds = kids(tr).filter((n) => n.tagName === 'TD');
    if (tds.length <= totalIdx) continue;
    const teamTd = tds.find((td) => td.querySelector('.team-template-team-standard, .block-team, .team-template-text, .name'));
    if (!teamTd) continue;
    const team = teamOf(teamTd) || decode(text(teamTd));
    const points = Number(text(tds[totalIdx]).replace(/[^\d.-]/g, ''));
    if (team && Number.isFinite(points)) rows.push({ team, points, qualified: /up|seedup|bg-up|background-color-up/i.test(cls(tr) + ' ' + (tr.getAttribute('style') || '')) });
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
