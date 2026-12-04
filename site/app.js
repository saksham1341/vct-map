import { K, layoutSeason, blockLayout, ordinal, teamColor } from './layout.js';
import { asOf, seasonSpan, teamSeason, allTeams, upcomingMatches, scorePicks, slotNames, matchKey, allMatches } from './season-view.js';

/* ---------- tiny DOM helpers ---------- */
const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const el = (t, a = {}, p) => { const e = document.createElementNS(NS, t); for (const k in a) if (a[k] != null) e.setAttribute(k, a[k]); p && p.appendChild(e); return e; };
const txt = (p, x, y, s, a = {}) => { const t = el('text', { x, y, ...a }, p); t.textContent = s; return t; };
const fit = (s, w, px = 6.3) => { s = String(s ?? ''); const n = Math.floor(w / px); return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Box outline with the top-right corner cut off: the shape every panel in the tree uses. */
const notch = (x, y, w, h, c = Math.min(14, w / 6, h / 3)) => `M${x},${y}H${x + w - c}L${x + w},${y + c}V${y + h}H${x}Z`;
const color = (region) => `var(--${region ?? 'global'})`;
// Intl formatters are expensive to create; build each once (same locale + options, so output is identical)
const F_MD = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const F_MON = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
const F_MONL = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
const F_DMY = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const F_LOCAL = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const MONS = Array.from({ length: 12 }, (_, m) => F_MON.format(Date.UTC(2001, m, 1)).toUpperCase());
const MONSL = Array.from({ length: 12 }, (_, m) => F_MONL.format(Date.UTC(2001, m, 1)).toUpperCase());
const fmtMemo = new Map();
const fmtDate = (d) => {
  if (!d) return '';
  let v = fmtMemo.get(d);
  if (v === undefined) { const t = Date.parse(d + 'T00:00:00Z'); v = Number.isNaN(t) ? '' : F_MD.format(t); fmtMemo.set(d, v); }
  return v;
};
const range = (ev) => (ev.sdate ? `${fmtDate(ev.sdate)} – ${fmtDate(ev.edate)}` : 'dates TBA');
function wrap(s, maxChars, maxLines = 2) {
  const words = String(s).split(/\s+/); const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if ((cur + ' ' + w).trim().length <= maxChars || !cur) lines[lines.length - 1] = (cur + ' ' + w).trim();
    else if (lines.length < maxLines) lines.push(w);
    else { lines[lines.length - 1] = fit(cur + ' ' + w, maxChars, 1); break; }
  }
  return lines;
}

/* ---------- state ---------- */
const S = {
  raw: null, data: null, lay: null, mode: 'overview', expanded: new Set(), follow: null,
  pickem: false, picks: {}, replay: null, autoExpanded: new Set(), // replay = { t, playing, span }
};
const svg = $('svg'), vp = $('vp');
let k = 1, tx = 0, ty = 0;
let WORLD = { x: 0, y: 0, w: 1, h: 1 };
let byIdFor = null, byIdMap = null; // events by id, rebuilt only when S.data is replaced
const byId = () => (byIdFor === S.data ? byIdMap : (byIdFor = S.data, byIdMap = new Map(S.data.events.map((e) => [e.id, e]))));

/* ---------- stage blocks (main canvas + modal) ---------- */
function drawBlock(g, ev, stage, si, lay, x, y) {
  const proj = stage.projected;
  const b = el('g', { class: `blk node${proj ? ' proj' : ''}`, 'data-ev': ev.id }, g);
  if (stage.type === 'standings') {
    el('path', { class: 'body', d: notch(x, y, lay.w, lay.h, 10) }, b);
    txt(b, x + 12, y + 17, fit(stage.title || 'Standings', lay.w - 80, 7), { 'font-size': 13, class: 'disp' });
    if (proj) txt(b, x + lay.w - 8, y + 16, 'LIKELY FORMAT', { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end', fill: 'var(--likely)' });
    stage.rows.forEach((r, i) => {
      const ry = y + 26 + i * K.ROW;
      const rg = el('g', { class: 'row node', 'data-team': r.team || null }, b);
      el('rect', { x: x + 2, y: ry, width: lay.w - 4, height: K.ROW }, rg);
      if (r.status === 'up' || r.status === 'seedup') el('rect', { x: x + 2, y: ry + 3, width: 3, height: K.ROW - 6, fill: 'var(--win)' }, b);
      if (r.status === 'down') el('rect', { x: x + 2, y: ry + 3, width: 3, height: K.ROW - 6, fill: 'var(--red)' }, b);
      txt(rg, x + 12, ry + 14, r.rank ?? '·', { 'font-size': 10, class: 'mono', fill: 'var(--muted)' });
      if (r.team) el('circle', { cx: x + 31, cy: ry + 10, r: 3, fill: teamColor(r.team) }, rg);
      txt(rg, x + 39, ry + 14, fit(r.team || r.label, lay.w - 105), { 'font-size': 11.5, fill: r.team ? 'var(--bone)' : 'var(--muted)' });
      if (r.record) txt(rg, x + lay.w - 8, ry + 14, r.record, { 'font-size': 10, class: 'mono', 'text-anchor': 'end', fill: 'var(--muted)' });
    });
    if (stage.note) txt(b, x + 12, y + 26 + stage.rows.length * K.ROW + 14, stage.note, { 'font-size': 10.5, fill: 'var(--muted)' });
    return b;
  }
  txt(b, x, y + 14, fit(stage.title || 'Bracket', 400, 7) + (proj ? '  · likely format (not announced yet)' : ''), { 'font-size': 13, class: 'disp', fill: proj ? 'var(--likely)' : 'var(--bone)' });
  for (const l of lay.links) {
    const a = { x: x + l.from.x + l.from.w, y: y + l.from.y + l.from.h / 2 }, c = { x: x + l.to.x, y: y + l.to.y + l.to.h / 2 };
    const mx = (a.x + c.x) / 2;
    el('path', { class: 'edge inner', d: `M${a.x},${a.y} H${mx} V${c.y} H${c.x}` }, b);
  }
  const pickOf = (path) => S.picks[matchKey(ev.id, si, path)];
  for (const m of lay.matches) {
    const mg = el('g', { class: `match node${m.node.projected ? ' proj' : ''}` }, b);
    const mx = x + m.x, my = y + m.y;
    el('path', { class: 'body', d: notch(mx, my, m.w, m.h, 6) }, mg);
    el('line', { x1: mx, x2: mx + m.w, y1: my + K.MROW, y2: my + K.MROW, stroke: 'var(--hair)' }, mg);
    const decided = m.node.opps?.some((o) => o.win);
    const { names, picked } = S.pickem ? slotNames(m.node, m.path, pickOf) : { names: m.node.opps.map((o) => o.team || o.label || null), picked: [] };
    const myPick = pickOf(m.path);
    (m.node.opps || []).slice(0, 2).forEach((o, i) => {
      const name = names[i];
      const isPick = S.pickem && !decided && myPick && name === myPick;
      const pickable = S.pickem && !decided && name && !/^(Loser|Winner) /.test(name);
      const og = el('g', { class: `opp node${decided ? (o.win ? ' win' : ' lose') : ''}${isPick ? ' pick' : ''}${pickable ? ' pickable' : ''}`, 'data-team': o.team || null,
        'data-pick': pickable ? JSON.stringify([ev.id, si, m.path, name]) : null }, mg);
      el('rect', { x: mx, y: my + i * K.MROW, width: m.w, height: K.MROW, fill: 'transparent' }, og);
      if (o.team) el('circle', { cx: mx + 7, cy: my + i * K.MROW + 10, r: 2.6, fill: teamColor(o.team) }, og);
      const label = (isPick ? '✓ ' : '') + (name || 'TBD');
      txt(og, mx + 14, my + i * K.MROW + 14, fit(label, m.w - 40, 6), { class: 't', 'font-size': 11, fill: o.team ? 'var(--bone)' : isPick || picked[i] ? 'var(--pickc)' : 'var(--muted)', 'font-style': picked[i] ? 'italic' : null });
      if (o.score != null) txt(og, mx + m.w - 8, my + i * K.MROW + 14, o.score, { 'font-size': 11, class: 'mono', 'text-anchor': 'end', fill: o.win ? 'var(--bone)' : 'var(--muted)' });
    });
    if (S.pickem && decided && myPick) {
      const ok = m.node.opps.find((o) => o.win); const right = ok && (ok.team === myPick || ok.label === myPick);
      txt(mg, mx + m.w - 4, my - 3, right ? '✓ pick' : '✗ pick', { 'font-size': 9, class: 'mono', 'text-anchor': 'end', fill: right ? 'var(--win)' : 'var(--red)' });
    } else if (m.node.bestOf) txt(mg, mx + m.w, my - 3, `Bo${m.node.bestOf}`, { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end', fill: 'var(--faint)' });
  }
  return b;
}

/* ---------- main render ---------- */
function render() {
  const bg = $('bg'), ge = $('edges'), gn = $('nodes');
  bg.replaceChildren(); ge.replaceChildren(); gn.replaceChildren();
  teamIdx = null; nodeIdx = null; hovered = null; marked.hl.clear(); marked.fl.clear(); svg.classList.remove('dim');
  S.lay = layoutSeason(S.data, { mode: S.mode, expanded: S.expanded });
  const L = S.lay;
  svg.classList.toggle('overview', S.mode === 'overview');
  L.lanes.forEach((l, i) => el('rect', { x: -400, y: l.y, width: L.width + 800, height: l.h, fill: l.region == null ? 'var(--lane-int)' : i % 2 ? 'var(--lane-b)' : 'var(--lane-a)' }, bg));
  for (const m of L.scale.months) el('line', { x1: m.x, x2: m.x, y1: 0, y2: L.height, class: m.month === 0 ? 'mline year' : 'mline' }, bg);
  el('line', { x1: L.scale.gutter - 30, x2: L.scale.gutter - 30, y1: 0, y2: L.height, class: 'mline gutter' }, bg);
  drawToday(bg);
  for (const l of L.links) {
    const { a, b } = l;
    const dx = Math.max(50, (b.x - a.x) * 0.5);
    const width = S.mode === 'overview' ? (l.edge.kind === 'qual' ? 2 + Math.log2(l.count + 1) * 1.6 : 2) : null;
    const p = el('path', { d: `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`,
      class: `edge ${l.edge.kind}${l.edge.planned ? ' planned' : ''}${l.major ? ' major' : ''}`, 'stroke-width': width }, ge);
    l.el = p;
  }
  if (S.mode === 'overview') drawOverview(gn); else drawDetail(gn, ge);
  const pad = S.mode === 'overview' ? 60 : 40;
  WORLD = { x: -pad, y: -pad, w: L.width + 2 * pad, h: L.height + 2 * pad };
  applyFollow();
  updateOverlays();
}

let todayLine = null; // spans the whole view height, whatever the content's height (see fitToday)
function fitToday() { if (todayLine?.isConnected) { todayLine.setAttribute('y1', (-ty) / k); todayLine.setAttribute('y2', (innerHeight - ty) / k); } }
function drawToday(bg) {
  todayLine = null;
  const t = S.replay ? S.replay.t : Date.now();
  const x = timeX(t);
  if (x == null) return;
  todayLine = el('line', { x1: x, x2: x, y1: -20, y2: S.lay.height + 20, class: 'today' }, bg);
}
/** x position of a moment in time on the season's date scale (null outside the season). */
function timeX(t) {
  const sc = S.lay.scale;
  return t < sc.t0 || t > sc.t1 ? null : sc.xOf(t);
}

function statusChip(ev) {
  if (ev.planned) return ['ANNOUNCED', 'var(--likely)'];
  if (ev.external) return [String(ev.sdate || '').slice(0, 4) || 'PRIOR', 'var(--muted)'];
  if (ev.status === 'live') return ['● LIVE', 'var(--red)'];
  if (ev.status === 'done') return ['DONE', 'var(--win)'];
  return ['UPCOMING', 'var(--muted)'];
}

function drawOverview(gn) {
  for (const n of S.lay.nodes) {
    const g = el('g', { class: `tile node ${n.kind}`, 'data-id': n.id }, gn);
    n.el = g;
    const ev = n.ev || n.members[0];
    const glob = n.global;
    const champ = ev.kind === 'champions';
    const region = ev.region;
    el('path', { class: 'body', d: notch(n.x, n.y, n.w, n.h, 26), style: `--c:${color(region)}` }, g);
    el('rect', { class: 'stripe', x: n.x, y: n.y, width: 8, height: n.h, fill: color(region) }, g);
    if (champ) g.classList.add('champ');
    if (n.span) el('rect', { class: 'span', x: n.span.x0, y: n.y + n.h - 5, width: Math.max(2, n.span.x1 - n.span.x0), height: 5, fill: color(region) }, g);
    const f = glob ? 1.25 : 1;
    if (n.kind === 'group') {
      const starts = n.members.map((m) => m.sdate).filter(Boolean).sort(), ends = n.members.map((m) => m.edate).filter(Boolean).sort();
      wrap(n.name, 16).forEach((line, i) => txt(g, n.x + 24, n.y + 44 + i * 32, line, { 'font-size': 30, class: 'disp' }));
      txt(g, n.x + 24, n.y + 112, starts.length ? `${fmtDate(starts[0])} – ${fmtDate(ends.at(-1))}` : '', { 'font-size': 17, fill: 'var(--muted)' });
      const done = n.members.filter((m) => m.status === 'done').length;
      txt(g, n.x + 24, n.y + 144, `${done}/${n.members.length} finished · zoom in for each`, { 'font-size': 15, fill: 'var(--muted)' });
      continue;
    }
    const [chip, chipC] = statusChip(ev);
    txt(g, n.x + n.w - 16, n.y + n.h - 14, chip, { 'font-size': 14 * f, class: 'mono', 'text-anchor': 'end', fill: chipC });
    const title = wrap(ev.short, glob ? 19 : 16);
    title.forEach((line, i) => txt(g, n.x + 24, n.y + 40 * f + i * 32 * f, line, { 'font-size': 31 * f, class: 'disp' }));
    const ty0 = n.y + 40 * f + title.length * 32 * f;
    txt(g, n.x + 24, ty0 + 2, fit([range(ev), ev.city].filter(Boolean).join(' · '), n.w - 40, 8.6 * f), { 'font-size': 16 * f, fill: 'var(--muted)' });
    let yy = ty0 + 38 * f;
    if (ev.winner) {
      const wg = el('g', { 'data-team': ev.winner }, g);
      txt(wg, n.x + 24, yy, `★ ${fit(ev.winner, n.w - 70, 13 * f)}`, { 'font-size': 23 * f, 'font-weight': 700, class: 'winner-t', fill: champ ? 'var(--gold)' : 'var(--bone)' });
      yy += 30 * f;
    }
    // where this event leads
    const outs = new Map();
    for (const p of ev.places) for (const q of p.qualifies) { if (!outs.has(q)) outs.set(q, []); outs.get(q).push(p.team); }
    const known = byId();
    for (const [q, teams] of outs) {
      if (!known.has(q) || yy > n.y + n.h - 10) continue;
      const names = teams.filter(Boolean);
      const label = `→ ${known.get(q).short}: ${names.length ? names.join(', ') : `${teams.length} spot${teams.length > 1 ? 's' : ''}`}`;
      txt(g, n.x + 24, yy, fit(label, n.w - 40, 8 * f), { 'font-size': 15 * f, fill: 'var(--bone-2)' });
      yy += 22 * f;
    }
    if (ev.kind === 'points' && ev.points) {
      const top = ev.points.slice(0, 3).map((p) => `${p.team}${p.points != null ? ` ${p.points}` : ' Q'}`).join(' · ');
      txt(g, n.x + 24, yy, fit(top, n.w - 40, 8), { 'font-size': 15, fill: 'var(--pts)' });
    }
  }
}

function drawDetail(gn, ge) {
  for (const n of S.lay.nodes) {
    const ev = n.ev;
    const g = el('g', { class: `card node${ev.planned ? ' planned' : ''}${ev.external ? ' external' : ''}`, 'data-id': ev.id }, gn);
    n.el = g;
    el('path', { class: 'body', d: notch(n.x, n.y, n.cw, n.cardH, 12) }, g);
    el('rect', { class: 'stripe', x: n.x, y: n.y, width: 4, height: n.cardH, fill: color(ev.region) }, g);
    const champ = ev.kind === 'champions';
    if (champ) g.classList.add('champ');
    if (n.span) el('rect', { class: 'span', x: n.span.x0, y: n.y + n.cardH - 3, width: Math.max(2, n.span.x1 - n.span.x0), height: 3, fill: color(ev.region) }, g);
    const canExpand = ev.stages.length > 0 && !ev.external;
    txt(g, n.x + 14, n.y + 21, (canExpand ? (S.expanded.has(ev.id) ? '▾ ' : '▸ ') : '') + fit(ev.short, n.cw - 80, 7.4), { 'font-size': 15, class: 'disp' });
    txt(g, n.x + 14, n.y + 38, fit([range(ev), ev.city].filter(Boolean).join(' · '), n.cw - (canExpand ? 100 : 24), 5.9), { 'font-size': 10.5, fill: 'var(--muted)' });
    if (canExpand) {
      const open = S.expanded.has(ev.id);
      const bw = open ? 74 : 60, bx = n.x + (open ? K.W : n.cw) - bw - 8, by = n.y + 27; // unfolded: end of the entrants column, next to the title
      const bt = el('g', { class: 'xbtn', 'data-toggle': ev.id }, g);
      el('rect', { x: bx, y: by, width: bw, height: 16 }, bt);
      txt(bt, bx + bw / 2, by + 11.5, open ? 'COLLAPSE' : 'EXPAND', { 'font-size': 9, class: 'mono', 'text-anchor': 'middle' });
    }
    const [chip, chipC] = statusChip(ev);
    txt(g, n.x + n.cw - 8, n.y + 16, chip, { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end', fill: chipC });
    if (n.divider != null) { const dy = n.rows[n.divider].y - K.DIV / 2; el('line', { x1: n.x + 10, x2: n.x + n.cw - 10, y1: dy, y2: dy, stroke: 'var(--hair-2)', 'stroke-dasharray': '3 3' }, g); }
    for (const r of n.rows) {
      const rg = el('g', { class: `row node ${r.type}${r.q ? ' q' : ''}`, 'data-team': r.team || null }, g);
      r.el = rg;
      el('rect', { x: r.x + 4, y: r.y, width: r.w - 4, height: r.h }, rg);
      if (r.team) el('circle', { cx: r.x + 12, cy: r.y + 10, r: 3, fill: teamColor(r.team) }, rg);
      const strong = r.type === 'place';
      txt(rg, r.x + 20, r.y + 14, fit(r.label, r.w - (r.tag ? 92 : 30), 6.1), { 'font-size': 11.3, 'font-weight': strong ? 600 : 400, fill: r.team ? (strong ? 'var(--bone)' : 'var(--bone-2)') : 'var(--muted)', 'font-style': r.type === 'info' ? 'italic' : null });
      if (r.tag) txt(rg, r.x + r.w - 8, r.y + 14, fit(r.tag, 78, 5.6), { 'font-size': 8.8, class: 'mono', 'text-anchor': 'end', fill: r.tag === 'SLOT' || r.tag.startsWith('→') ? 'var(--accent)' : r.tag.endsWith('PTS') ? 'var(--pts)' : 'var(--muted)' });
    }
    if (ev.winner && champ) txt(g, n.x + 14, n.y + n.cardH + 24, `★ ${ev.winner}`, { 'font-size': 22, class: 'disp', fill: 'var(--gold)' });
    // an unfolded card draws its stages inside its own frame; team paths between them come from the layout's links
    n.blocks.forEach((bk) => drawBlock(g, ev, bk.stage, bk.index, bk.lay, bk.x, bk.y));
    if (n.open) g.classList.add('open');
  }
}

/* ---------- class bookkeeping: index team elements once per render, remember what got marked ---------- */
let teamIdx = null; // team -> [[element, its card/block/match/tile]]
function teamEls(team) {
  if (!teamIdx) {
    teamIdx = new Map();
    for (const n of svg.querySelectorAll('[data-team]')) {
      const t = n.getAttribute('data-team');
      if (!teamIdx.has(t)) teamIdx.set(t, []);
      teamIdx.get(t).push([n, n.closest('.card,.blk,.match,.tile')]);
    }
  }
  return teamIdx.get(team) || [];
}
const marked = { hl: new Set(), fl: new Set() };
const mark = (cls, e) => { if (e) { e.classList.add(cls); marked[cls].add(e); } };
const unmarkAll = (cls) => { for (const e of marked[cls]) e.classList.remove(cls); marked[cls].clear(); };

/* ---------- following a team ---------- */
function eventsOfTeam(team) {
  const ids = new Set();
  for (const ev of S.data.events) {
    if (ev.entrants.some((x) => x.team === team) || (ev.placements || []).some((p) => p.team === team) || ev.winner === team || ev.points?.some((p) => p.team === team)) ids.add(ev.id);
  }
  return ids;
}
function markSelected() {
  svg.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
  if (drawer.hidden || !S.openEvent) return;
  const n = S.lay.nodes.find((x) => x.id === S.openEvent || x.members?.some((m) => m.id === S.openEvent));
  n?.el.classList.add('sel');
  $('nodes').querySelectorAll(`.blk[data-ev="${CSS.escape(S.openEvent)}"]`).forEach((b) => b.classList.add('sel'));
}
function applyFollow() {
  markSelected();
  svg.classList.toggle('following', Boolean(S.follow));
  unmarkAll('fl');
  if (!S.follow) return;
  const team = S.follow;
  svg.style.setProperty('--team', teamColor(team));
  for (const [n, box] of teamEls(team)) { mark('fl', n); mark('fl', box); }
  const ids = eventsOfTeam(team);
  if (S.mode === 'overview') {
    for (const n of S.lay.nodes) if ((n.ev && ids.has(n.ev.id)) || n.members?.some((m) => ids.has(m.id))) mark('fl', n.el);
    for (const l of S.lay.links) if (l.teams?.has(team)) mark('fl', l.el);
  } else {
    for (const n of S.lay.nodes) if (ids.has(n.id)) mark('fl', n.el);
    for (const l of S.lay.links) if (l.team === team) mark('fl', l.el);
  }
}
function follow(team, { open = true, fly = false } = {}) {
  S.follow = team || null;
  $('followInput').value = team || '';
  $('followClear').hidden = !team;
  applyFollow();
  setHash();
  if (team && open) openTeam(team);
  if (team && fly) flyToEvents([...eventsOfTeam(team)]);
}

/* ---------- transient hover highlight ---------- */
let hovered = null; // what is highlighted now ('t:'+team or 'n:'+id): moving within it changes nothing
function clearHL() { hovered = null; svg.classList.remove('dim'); unmarkAll('hl'); }
function hlTeam(team) {
  clearHL(); hovered = 't:' + team; svg.classList.add('dim');
  for (const [n, box] of teamEls(team)) { mark('hl', n); mark('hl', box); }
  for (const l of S.lay.links) if (l.team === team || l.teams?.has(team)) mark('hl', l.el);
}
function hlNode(id) {
  clearHL(); hovered = 'n:' + id; svg.classList.add('dim');
  const byNode = nodeIndex();
  const n = byNode.get(id); if (!n) return;
  mark('hl', n.el);
  for (const l of S.lay.links) if (l.from === id || l.to === id) {
    mark('hl', l.el);
    mark('hl', byNode.get(l.from === id ? l.to : l.from)?.el);
  }
  $('nodes').querySelectorAll(`.blk[data-ev="${CSS.escape(id)}"]`).forEach((b) => { mark('hl', b); b.querySelectorAll('.match').forEach((m) => mark('hl', m)); });
}
let nodeIdx = null;
const nodeIndex = () => nodeIdx || (nodeIdx = new Map(S.lay.nodes.map((x) => [x.id, x])));
$('nodes').addEventListener('mouseover', (e) => {
  if (drag.on) return;
  const t = e.target.closest('[data-team]');
  if (t) { const key = 't:' + t.getAttribute('data-team'); return key === hovered ? undefined : hlTeam(t.getAttribute('data-team')); }
  const c = e.target.closest('.card,.tile');
  if (c && 'n:' + c.getAttribute('data-id') !== hovered) hlNode(c.getAttribute('data-id'));
});
$('nodes').addEventListener('mouseleave', clearHL);

/* ---------- drawer: event + team ---------- */
const drawer = $('drawer');
/** Panel markup with its first heading and the close button in a sticky header that condenses once you scroll. */
function withHead(closeAct, html) {
  const m = html.match(/^\s*<(h2|h3)>([\s\S]*?)<\/\1>/);
  const head = m ? `<${m[1]}>${m[2]}</${m[1]}>` : '';
  return `<div class="phead">${head}<button class="x" data-act="${closeAct}" aria-label="Close">✕</button></div><div class="pbody">${m ? html.slice(m[0].length) : html}</div>`;
}
for (const p of [drawer, $('panel')]) p.addEventListener('scroll', () => p.classList.toggle('scrolled', p.scrollTop > 6), { passive: true });
function showDrawer(html) {
  if (drawer.classList.contains('scrolled')) { drawer.scrollTop = 0; drawer.classList.remove('scrolled'); }
  drawer.innerHTML = withHead('close', html);
  drawer.hidden = false;
}
drawer.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]'); if (!a) return;
  const v = a.getAttribute('data-v');
  ({
    close: () => { drawer.hidden = true; markSelected(); setHash(); },
    expand: () => { S.autoExpanded.delete(v); toggleExpand(v); },
    stages: () => openStages(byId().get(v)),
    follow: () => follow(v, { fly: true }),
    event: () => { flyToEvents([v]); openEvent(v); },
    unfollow: () => { follow(null); drawer.hidden = true; },
    road: () => roadToTitle(),
  })[a.getAttribute('data-act')]?.();
});
function openEvent(id) {
  const ev = byId().get(id); if (!ev) return;
  S.openEvent = id; setHash();
  setTimeout(markSelected);
  const chips = [ev.region ?? 'International', ev.planned ? 'announced' : ev.status, ev.projectedNote ? 'projected format' : null, ev.tier].filter(Boolean)
    .map((c) => `<span class="chip ${/projected|announced/.test(c) ? 'proj' : c}">${esc(c)}</span>`).join('');
  const kv = [['When', range(ev)], ['Where', [ev.city, ev.country].filter(Boolean).join(', ')], ['Teams', ev.teamCount || ev.entrants.length || '']]
    .filter(([, v]) => v).map(([k2, v]) => `<dt>${k2}</dt><dd>${esc(v)}</dd>`).join('');
  const evs = byId();
  const quals = ev.places.filter((p) => p.qualifies.length && evs.has(p.qualifies[0])).map((p) => `<li>${ordinal(p.place)}${p.team ? ` · <a href="#" data-act="follow" data-v="${esc(p.team)}">${esc(p.team)}</a>` : ''} → <a href="#" data-act="event" data-v="${esc(p.qualifies[0])}">${esc(evs.get(p.qualifies[0]).short)}</a></li>`).join('');
  const podium = (ev.placements || []).slice(0, 4).filter((p) => p.team).map((p) => `<li>${esc(p.place)} · <a href="#" data-act="follow" data-v="${esc(p.team)}">${esc(p.team)}</a></li>`).join('');
  const canExpand = ev.stages.length > 0 && !ev.external;
  showDrawer(`<h2>${esc(ev.name)}</h2><div class="chips">${chips}</div><dl>${kv}</dl>
    ${ev.winner ? `<div class="winner" data-act="follow" data-v="${esc(ev.winner)}">★ ${esc(ev.winner)}</div>` : ''}
    <div class="btns">
      ${canExpand ? `<button data-act="expand" data-v="${esc(ev.id)}">${S.expanded.has(ev.id) ? 'Collapse bracket' : 'Expand bracket in tree'}</button>` : ''}
      ${ev.stages.length ? `<button data-act="stages" data-v="${esc(ev.id)}">Open bracket</button>` : ''}
      ${ev.url ? `<a class="btnlink" href="${esc(ev.url)}" target="_blank" rel="noopener">Liquipedia ↗</a>` : ''}
    </div>
    ${podium ? `<p><b>Final standings</b></p><ul>${podium}</ul>` : ''}
    ${quals ? `<p><b>Qualification</b></p><ul>${quals}</ul>` : ''}
    ${ev.projectedNote ? `<p>${esc(ev.projectedNote)}</p>` : ''}${ev.notes.map((n) => `<p>${esc(n)}</p>`).join('')}
    ${ev.planned ? '<p class="muted">Liquipedia has no page for this event yet; it is drawn from Riot\'s announcement and fills in automatically once the page exists.</p>' : ''}`);
}
function openTeam(team) {
  const s = teamSeason(S.data, team);
  const rows = s.events.map((r) => {
    const res = r.kind === 'points' ? (r.points === 'Q' || r.points == null ? 'qualified on points' : `${r.points} pts`) : [r.placement ? `${r.placement}` : null, r.w + r.l ? `${r.w}–${r.l}` : null].filter(Boolean).join(' · ');
    const q = r.qualified.map((id) => byId().get(id)?.short).filter(Boolean).map((x) => `→ ${esc(x)}`).join(' ');
    return `<li><a href="#" data-act="event" data-v="${esc(r.id)}">${esc(r.short)}</a> <span class="muted">${esc(res)}</span> ${q ? `<span class="qual">${q}</span>` : ''}</li>`;
  }).join('');
  const last = s.events.filter((r) => r.kind !== 'points').at(-1);
  const evs = byId();
  const road = s.road.length > 1 ? s.road.map((r, i) => {
    const ev = evs.get(r.id);
    const how = r.via ? `<span class="muted">as ${ordinal(r.via.place)} of ${esc(evs.get(r.via.event)?.short || 'a qualifier')}</span>` : (i === 0 ? '<span class="muted">' + esc(ev?.entrants.find((x) => x.team === team)?.invite ? 'entered as a partner / invited team' : 'started here') + '</span>' : '');
    return `<li><a href="#" data-act="event" data-v="${esc(r.id)}">${esc(ev?.short || r.id)}</a> ${how}</li>`;
  }).join('') : '';
  const target = s.road.length ? evs.get(s.road.at(-1).id)?.short : null;
  showDrawer(`<h2><span class="swatch" style="background:${teamColor(team)}"></span>${esc(team)}</h2>
    <div class="chips">${s.champion ? '<span class="chip gold">★ champion</span>' : ''}<span class="chip">${s.events.length} events</span><span class="chip">series ${s.w}–${s.l}</span></div>
    ${last && !s.champion ? `<p class="muted">Season ended at ${esc(last.short)}${last.placement ? ` (${esc(last.placement)})` : ''}.</p>` : ''}
    ${road ? `<p><b>${s.champion ? 'Road to the title' : `How they reached ${esc(target)}`}</b></p><ol class="road">${road}</ol>` : ''}
    <p><b>Season</b></p><ol class="path">${rows}</ol>
    <div class="btns"><button data-act="unfollow">Stop following</button></div>
    <p class="muted">Series record: every played bracket match plus group-stage match records, each match counted once.</p>`);
}
function openStages(ev) {
  const m = $('msvg'); m.replaceChildren();
  let x = 10, h = 0;
  const g = el('g', {}, m);
  ev.stages.forEach((s, si) => { const lay = blockLayout(s); drawBlock(g, ev, s, si, lay, x, 10); x += lay.w + 40; h = Math.max(h, lay.h); });
  m.setAttribute('width', x); m.setAttribute('height', h + 20);
  $('mHead').innerHTML = `${esc(ev.name)}<span>${esc(range(ev))}${ev.url ? ` · <a href="${esc(ev.url)}" target="_blank" rel="noopener">Liquipedia ↗</a>` : ''}</span>`;
  $('modal').hidden = false;
  m.__ev = ev;
}
$('mClose').onclick = () => ($('modal').hidden = true);
$('modal').onclick = (e) => { if (e.target.id === 'modal') $('modal').hidden = true; };
$('msvg').addEventListener('click', (e) => {
  const p = e.target.closest('[data-pick]'); if (p) { togglePick(JSON.parse(p.getAttribute('data-pick'))); openStages(byId().get($('msvg').__ev.id)); return; }
  const t = e.target.closest('[data-team]'); if (t) { $('modal').hidden = true; follow(t.getAttribute('data-team')); }
});

function toggleExpand(id) {
  if (S.mode !== 'detail') return;
  const before = S.lay.nodes.find((n) => n.id === id);
  S.expanded.has(id) ? S.expanded.delete(id) : S.expanded.add(id);
  render();
  const after = S.lay.nodes.find((n) => n.id === id);
  if (before && after) { tx += (before.x - after.x) * k; ty += (before.y - after.y) * k; apply(); }
  if (!drawer.hidden && S.openEvent === id) openEvent(id);
}

/* ---------- next up / season status panel ---------- */
function renderPanel() {
  const P = $('panel');
  if (P.hidden) return;
  const now = S.replay ? S.replay.t : Date.now();
  const d = S.data;
  const evs = d.events.filter((e) => !e.external);
  const live = evs.filter((e) => e.status === 'live');
  const upcoming = evs.filter((e) => e.status === 'upcoming' && e.sdate).sort((a, b) => a.sdate.localeCompare(b.sdate)).slice(0, 6);
  const matches = upcomingMatches(d, now).slice(0, 10);
  const champ = evs.find((e) => e.kind === 'champions');
  const open = evs.filter((e) => e.status !== 'done').reduce((n, e) => n + e.entrants.filter((x) => !x.team).length, 0);
  const days = (s) => Math.ceil((Date.parse(s) - now) / 864e5);
  const fmtT = (t) => F_LOCAL.format(t);
  const sc = scorePicks(d, S.picks);
  P.innerHTML = withHead('pclose', `<h3>${champ?.winner ? `Season complete` : live.length ? 'Happening now' : 'Coming up'}</h3>
    ${champ?.winner ? `<div class="winner" data-pfollow="${esc(champ.winner)}">★ ${esc(champ.winner)}</div><div class="btns"><button data-act="road">Road to the title</button><button data-act="replay">Replay the season</button></div>` : ''}
    ${live.map((e) => `<div class="pi live" data-pev="${esc(e.id)}"><b>● ${esc(e.short)}</b><span>${esc(range(e))}</span></div>`).join('')}
    ${matches.length ? `<h4>Next matches</h4>${matches.map(({ ev, m }) => `<div class="pi" data-pev="${esc(ev.id)}"><b>${esc(m.opps.map((o) => o.team || o.label || 'TBD').join(' vs '))}</b><span>${esc(ev.short)} · ${esc(fmtT(m.time))}</span></div>`).join('')}` : ''}
    ${upcoming.length ? `<h4>Next events</h4>${upcoming.map((e) => `<div class="pi" data-pev="${esc(e.id)}"><b>${esc(e.short)}</b><span>${days(e.sdate) > 0 ? `in ${days(e.sdate)} days` : 'starting'} · ${esc(range(e))}</span></div>`).join('')}` : ''}
    ${!champ?.winner && open ? `<p class="muted">${open} qualification slots still open.</p>` : ''}
    ${sc.made ? `<h4>Your picks</h4><p>${sc.made} made · <span class="ok">${sc.right} right</span> · <span class="bad">${sc.wrong} wrong</span></p>` : ''}`);
}
$('panel').addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]');
  if (a) { ({ pclose: () => ($('panel').hidden = true), road: roadToTitle, replay: startReplay })[a.getAttribute('data-act')]?.(); return; }
  const ev = e.target.closest('[data-pev]'); if (ev) { const id = ev.getAttribute('data-pev'); flyToEvents([id]); openEvent(id); return; }
  const f = e.target.closest('[data-pfollow]'); if (f) follow(f.getAttribute('data-pfollow'), { fly: true });
});

/* ---------- road to the title (follow the champion + guided tour) ---------- */
let tour = null;
function roadToTitle() {
  const champ = S.data.events.find((e) => e.kind === 'champions');
  if (!champ?.winner) return;
  follow(champ.winner, { open: true });
  const path = teamSeason(S.data, champ.winner).road.map((r) => r.id);
  if (S.mode !== 'overview') setMode('overview');
  let i = 0;
  clearInterval(tour);
  const step = () => { if (i >= path.length) { clearInterval(tour); tour = null; flyToEvents(path); return; } flyToEvents([path[i++]], 0.9); };
  step();
  tour = setInterval(step, 1500);
}
const stopTour = () => { if (tour) { clearInterval(tour); tour = null; } };

/* ---------- replay ---------- */
let replayTimer = null;
function startReplay() {
  const span = seasonSpan(S.raw);
  S.replay = { t: span.start, span, playing: false };
  $('replay').hidden = false;
  $('rSlider').min = span.start; $('rSlider').max = span.end; $('rSlider').step = 864e5; $('rSlider').value = span.start;
  setReplayTime(span.start);
  playReplay(true);
}
function setReplayTime(t) {
  S.replay.t = t;
  S.data = asOf(S.raw, t);
  $('rDate').textContent = F_DMY.format(t);
  $('rSlider').value = t;
  const keep = { k, tx, ty };
  render(); k = keep.k; tx = keep.tx; ty = keep.ty; apply();
  renderPanel(); renderStrip();
}
function playReplay(on) {
  S.replay.playing = on;
  $('rPlay').textContent = on ? '❚❚' : '▶';
  clearInterval(replayTimer);
  if (!on) return;
  const step = (S.replay.span.end - S.replay.span.start) / 140;
  replayTimer = setInterval(() => {
    const t = Math.min(S.replay.span.end, S.replay.t + step);
    setReplayTime(t);
    if (t >= S.replay.span.end) playReplay(false);
  }, 110);
}
function stopReplay() {
  clearInterval(replayTimer);
  S.replay = null; S.data = S.raw;
  $('replay').hidden = true;
  const keep = { k, tx, ty }; render(); k = keep.k; tx = keep.tx; ty = keep.ty; apply(); renderPanel(); renderStrip();
}
$('rPlay').onclick = () => playReplay(!S.replay.playing);
$('rSlider').oninput = (e) => { playReplay(false); setReplayTime(Number(e.target.value)); };
$('rClose').onclick = stopReplay;

/* ---------- pick'em ---------- */
const picksKey = () => `vct-picks-${S.raw.season}`;
function togglePick([evId, si, path, name]) {
  const key = matchKey(evId, si, path);
  if (S.picks[key] === name) delete S.picks[key]; else S.picks[key] = name;
  localStorage.setItem(picksKey(), JSON.stringify(S.picks));
  const keep = { k, tx, ty }; render(); k = keep.k; tx = keep.tx; ty = keep.ty; apply();
  updatePickBar(); renderPanel();
}
function updatePickBar() {
  const bar = $('pickbar');
  bar.hidden = !S.pickem;
  if (!S.pickem) return;
  const open = allMatches(S.data).filter(({ m }) => !m.opps.some((o) => o.win)).length;
  const sc = scorePicks(S.data, S.picks);
  bar.innerHTML = open
    ? `<b>Pick'em</b> · click a team in any unplayed match to pick the winner — picks carry forward through the bracket · ${sc.made} picks${sc.right + sc.wrong ? ` · <span class="ok">${sc.right} right</span> · <span class="bad">${sc.wrong} wrong</span>` : ''} <button data-act="clearpicks">Clear</button>`
    : `<b>Pick'em</b> · every match this season has been played${sc.made ? ` · you got <span class="ok">${sc.right}</span> of ${sc.right + sc.wrong} right` : ''} — switch to the current season to make picks.`;
}
$('pickbar').addEventListener('click', (e) => {
  if (e.target.closest('[data-act="clearpicks"]')) { S.picks = {}; localStorage.removeItem(picksKey()); const keep = { k, tx, ty }; render(); k = keep.k; tx = keep.tx; ty = keep.ty; apply(); updatePickBar(); }
});

/* ---------- overlays: zoom-aware time axis + region labels ---------- */
const DAY = 864e5;
const UNITS = [
  { u: 'day', days: 1 }, { u: 'week', days: 7 }, { u: 'month', days: 30.4 }, { u: 'quarter', days: 91 }, { u: 'year', days: 365 },
];
const MON = (t, long) => (long ? MONSL : MONS)[new Date(t).getUTCMonth()];
/** Start of the unit containing t (UTC). Weeks start on Monday. */
function floorTo(u, t) {
  const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (u === 'day') return Date.UTC(y, m, d.getUTCDate());
  if (u === 'week') return Date.UTC(y, m, d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (u === 'month') return Date.UTC(y, m, 1);
  if (u === 'quarter') return Date.UTC(y, m - (m % 3), 1);
  return Date.UTC(y, 0, 1);
}
function nextOf(u, t) {
  const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth(), dd = d.getUTCDate();
  return u === 'day' ? Date.UTC(y, m, dd + 1) : u === 'week' ? Date.UTC(y, m, dd + 7) : u === 'month' ? Date.UTC(y, m + 1, 1) : u === 'quarter' ? Date.UTC(y, m + 3, 1) : Date.UTC(y + 1, 0, 1);
}
function unitLabel(u, t, major) {
  const d = new Date(t);
  if (u === 'day') return String(d.getUTCDate());
  if (u === 'week') return `${MON(t)} ${d.getUTCDate()}`;
  if (u === 'month') return major ? `${MON(t, true)} ${d.getUTCFullYear()}` : MON(t);
  if (u === 'quarter') return `Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
  return String(d.getUTCFullYear());
}
/**
 * One ruler row that splits where there's room: each year breaks into months if its months fit, each month into days
 * or weeks if they fit at that point of the (possibly stretched) scale. Where a year or month starts its name is bold.
 * The period you're inside stays pinned at the left edge. TODAY sits on the ruler.
 */
function axisHTML(sc) {
  const toX = (t) => sc.xOf(t) * k + tx;
  const toT = (sx) => sc.tOf((sx - tx) / k);
  const lo = Math.max(sc.t0, toT(0)), hi = Math.min(sc.t1, toT(innerWidth));
  const pxDay = (a, b) => sc.minPpd(a, b) * k;
  const nowT = S.replay ? S.replay.t : Date.now(), nowX = toX(nowT);
  const ticks = [];
  const tick = (t, level, label) => { const ms = floorTo('month', t) === t; ticks.push({ t, x: toX(t), level, label, ms, ys: ms && new Date(t).getUTCMonth() === 0 }); };
  const year = (y) => new Date(y).getUTCFullYear();
  for (let y = floorTo('year', lo); y <= hi; y = nextOf('year', y)) {
    const ye = nextOf('year', y);
    if (pxDay(Math.max(y, lo), Math.min(ye, hi)) * 30.4 >= 46) {
      for (let m = Math.max(y, floorTo('month', lo)); m < ye && m <= hi; m = nextOf('month', m)) {
        const me = nextOf('month', m), p = pxDay(Math.max(m, lo), Math.min(me, hi));
        if (p >= 24) for (let d = m; d < me && d <= hi; d = nextOf('day', d)) { if (d >= lo - DAY) tick(d, 'day', String(new Date(d).getUTCDate())); }
        else if (p * 7 >= 58) { tick(m, 'month', MON(m)); for (let w = nextOf('week', floorTo('week', m)); w < me && w <= hi; w = nextOf('week', w)) tick(w, 'week', `${MON(w)} ${new Date(w).getUTCDate()}`); }
        else tick(m, 'month', MON(m));
      }
    } else tick(y, 'year', String(year(y)));
  }
  // bold context at the start of each year / month; skip ticks the TODAY line would cut
  const out = [];
  let pinned = null;
  const first = ticks.find((t) => t.x >= 0);
  const ctx = (t, level) => (level === 'day' || level === 'week' ? `${MON(t)} ${year(t)}` : String(year(t)));
  if (first && toX(sc.t0) < 30) {
    const lvl = first.level;
    const start = lvl === 'day' || lvl === 'week' ? floorTo('month', Math.max(lo, sc.t0)) : floorTo('year', Math.max(lo, sc.t0));
    const nextStart = lvl === 'day' || lvl === 'week' ? nextOf('month', start) : nextOf('year', start);
    if (toX(Math.max(start, sc.t0)) < 30 && toX(nextStart) > 130) pinned = ctx(start, lvl);
  }
  // labels never overlap: bold year/month starts are placed first, other labels only where there's room
  for (const t of ticks) {
    const lead = t.ms && t.level !== 'month' && t.level !== 'year' ? 9 : 0; // bold "APR 2026"
    t.w = 14 + 7.4 * ((t.level === 'day' ? 2 : t.label.length) + lead);
  }
  const isStart = (t) => t.ms || t.level === 'year';
  const firstMonth = floorTo('month', sc.t0);
  const kept = [];
  const free = (t) => kept.every((o) => t.x + t.w <= o.x || o.x + o.w <= t.x);
  for (const t of ticks.filter(isStart)) if (free(t)) kept.push(t);
  for (const t of ticks.filter((t) => !isStart(t))) if (free(t)) kept.push(t);
  kept.sort((a, b) => a.x - b.x);
  for (const t of kept) {
    if (pinned && t.x < 80) continue;
    if (t.x < -200 || t.x > innerWidth) continue;
    const isYear = t.ys || t.t === firstMonth;
    const isMonth = t.ms;
    let html;
    if (t.level === 'year') html = `<b>${t.label}</b>`;
    else if (t.level === 'month') html = isYear ? `<b>${year(t.t)}</b> ${t.label}` : t.label;
    else html = isMonth ? `<b>${MON(t.t)}${isYear || new Date(t.t).getUTCMonth() === 0 ? ` ${year(t.t)}` : ''}</b> ${t.level === 'day' ? t.label : ''}` : t.label;
    if (nowX - t.x > 0 && nowX - t.x < 40) html = '';
    out.push(`<span class="tick${isYear || (isMonth && t.level !== 'month') ? ' maj' : ''}" style="left:${t.x}px">${html}</span>`);
  }
  if (pinned) out.unshift(`<span class="pin">${pinned}</span>`);
  if (nowT >= sc.t0 && nowT <= sc.t1) out.push(`<span class="now" style="left:${nowX}px"><i>${S.replay ? F_MD.format(nowT).toUpperCase() : 'TODAY'}</i></span>`);
  if (sc.gutter * k + tx > 120) out.push(`<span class="tick pre" style="left:${Math.max(16, tx + 16)}px">EARLIER</span>`);
  return out.join('');
}
/** Skip DOM writes when nothing changed (a vertical pan leaves the ruler as it was, a horizontal one the lanes). */
let lastAxis = null, lastLanes = null;
const axisEl = $('axis'), lanesEl = $('lanes');
function updateOverlays() {
  if (!S.lay) return;
  const L = S.lay;
  const a = axisHTML(L.scale);
  if (a !== lastAxis) { lastAxis = a; axisEl.innerHTML = a; }
  const l = L.lanes.map((l) => {
    const y0 = l.y * k + ty, y1 = (l.y + l.h) * k + ty;
    const top = Math.max(y0, 83), bot = Math.min(y1, innerHeight);
    if (bot - top < 30) return '';
    return `<span style="top:${top}px;height:${bot - top}px;color:${color(l.region)}"><b>${(l.region ?? 'International').toUpperCase()}</b></span>`;
  }).join('');
  if (l !== lastLanes) { lastLanes = l; lanesEl.innerHTML = l; }
}

/* ---------- pan / zoom / modes ---------- */
const stage = $('stage');
const drag = { on: false, moved: 0, last: null };
/* Bounded navigation: you can't zoom out past the whole map fitting the view, can't pan the map out of view,
   and can't zoom in past the single smallest thing under the cursor filling the view. */
const drawerW = () => Math.min(430, innerWidth - 32); // = the CSS width; computing it avoids a forced layout per frame
const VIEW = () => ({ x0: 30, y0: 98, x1: innerWidth - 16 - (drawer && !drawer.hidden ? drawerW() + 16 : 0), y1: innerHeight - 40 }); // free area between the chrome
const kFit = () => { const v = VIEW(); return Math.min((v.x1 - v.x0) / WORLD.w, (v.y1 - v.y0) / WORLD.h); };
function clampView() {
  const v = VIEW();
  k = Math.max(kFit(), Math.min(12, k));
  const axis = (t, lo, hi, w0, wsize) => {
    const size = wsize * k;
    return size <= hi - lo ? lo + (hi - lo - size) / 2 - w0 * k : Math.min(lo - w0 * k, Math.max(hi - (w0 + wsize) * k, t));
  };
  tx = axis(tx, v.x0, v.x1, WORLD.x, WORLD.w);
  ty = axis(ty, v.y0, v.y1, WORLD.y, WORLD.h);
}
let flushQueued = false;
function flushView() { flushQueued = false; vp.setAttribute('transform', `translate(${tx},${ty}) scale(${k})`); fitToday(); cull(); updateOverlays(); }
/**
 * Off-screen culling: cards/tiles and links well outside the view (200px margin) get display:none, so the browser only
 * lays out and paints what can be seen. Rects come from the layout (no DOM reads); display is only written on change.
 */
function cull() {
  const L = S.lay; if (!L) return;
  const M = 200, X1 = innerWidth + M, Y1 = innerHeight + M;
  const vis = (x0, y0, x1, y1) => x1 * k + tx >= -M && x0 * k + tx <= X1 && y1 * k + ty >= -M && y0 * k + ty <= Y1;
  const set = (e, show) => { if (e && (e.__shown ?? true) !== show) { e.__shown = show; e.style.display = show ? '' : 'none'; } };
  // pads cover what a card draws just outside its box (the Champions winner line, stroke widths)
  for (const n of L.nodes) set(n.el, vis(n.x - 40, n.y - 40, n.x + Math.max(n.w, n.cw || 0) + 40, n.y + n.h + 60));
  // a link's curve stays inside its endpoints' box plus the control-point overshoot (<= 50)
  for (const l of L.links) set(l.el, vis(Math.min(l.a.x, l.b.x) - 60, Math.min(l.a.y, l.b.y) - 20, Math.max(l.a.x, l.b.x) + 60, Math.max(l.a.y, l.b.y) + 20));
}
const apply = () => { clampView(); flushView(); };
/** Input handlers: clamp now, write the transform + ruler once per frame however many wheel/pointer events arrive in it. */
const applySoon = () => { clampView(); if (!flushQueued) { flushQueued = true; requestAnimationFrame(() => flushQueued && flushView()); } };
function fitAll() { k = kFit(); apply(); }
/** Share of the view a world-space box takes on screen (its larger dimension). */
function frac(r) { const v = VIEW(); return Math.max((r.w * k) / (v.x1 - v.x0), (r.h * k) / (v.y1 - v.y0)); }
/** Zoom at which a world-space box just fills the view. */
function kFill(r, pad = 0.92) { const v = VIEW(); return pad * Math.min((v.x1 - v.x0) / r.w, (v.y1 - v.y0) / r.h); }
/** The deepest thing under a screen point: a match, a standings table, an event card, or an overview tile. */
function thingAt(sx, sy) {
  const wx = (sx - tx) / k, wy = (sy - ty) / k;
  const inR = (r) => wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h;
  for (const n of S.lay.nodes) {
    if (!inR(n)) continue;
    if (S.mode === 'overview') return { node: n, kind: 'tile', rect: n };
    for (const b of n.blocks) {
      const br = { x: b.x, y: b.y, w: b.lay.w, h: b.lay.h };
      if (!inR(br)) continue;
      if (b.stage.type === 'bracket') {
        const m = b.lay.matches.find((m) => inR({ x: b.x + m.x, y: b.y + m.y, w: m.w, h: m.h }));
        if (m) return { node: n, kind: 'match', rect: { x: b.x + m.x, y: b.y + m.y, w: m.w, h: m.h } };
      }
      return { node: n, kind: 'block', rect: br };
    }
    return { node: n, kind: 'card', rect: { x: n.x, y: n.y, w: n.cw, h: n.cardH } };
  }
  return null;
}
/** Re-lay out (mode switch or unfold) keeping one event's top-left corner at the same place on screen. */
function relayoutAnchored(id, change) {
  const find = () => S.lay.nodes.find((n) => n.id === id || n.members?.some((m) => m.id === id));
  const a = find(); const sx = a ? a.x * k + tx : 0, sy = a ? a.y * k + ty : 0;
  change();
  const b = find();
  if (a && b) { tx = sx - b.x * k; ty = sy - b.y * k; }
  apply();
}
function nodeAt(sx, sy) {
  const wx = (sx - tx) / k, wy = (sy - ty) / k;
  let best = null, bd = Infinity;
  for (const n of S.lay.nodes) {
    const dx = Math.max(n.x - wx, 0, wx - (n.x + n.w)), dy = Math.max(n.y - wy, 0, wy - (n.y + n.h));
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}
/** Switch between overview and detail, keeping the event under (sx, sy) in place. */
function setMode(mode, sx = innerWidth / 2, sy = innerHeight / 2, focusId = null) {
  if (S.mode === mode) return;
  const anchor = focusId ? S.lay.nodes.find((n) => n.id === focusId || n.members?.some((m) => m.id === focusId)) : nodeAt(sx, sy);
  const evId = focusId || anchor?.ev?.id || anchor?.members?.[0]?.id;
  S.mode = mode;
  $('back').hidden = mode === 'overview';
  render();
  const target = S.lay.nodes.find((n) => n.id === evId || n.members?.some((m) => m.id === evId));
  k = mode === 'detail' ? 0.62 : 0.45;
  if (target) { tx = sx - (target.x + Math.min(target.w, 300) / 2) * k; ty = sy - (target.y + Math.min(target.h, 200) / 2) * k; }
  apply();
}
function zoomAt(f, cx, cy) {
  const th = thingAt(cx, cy);
  let nk = k * f;
  // zoom-in stops once the deepest thing under the cursor fills the view (tiles unfold into cards before that)
  if (f > 1 && th && th.kind !== 'tile') nk = Math.min(nk, Math.max(k, kFill(th.rect)));
  nk = Math.max(kFit(), Math.min(12, nk));
  const atFloor = f < 1 && k <= kFit() * 1.0001;
  tx = cx - (cx - tx) * nk / k; ty = cy - (cy - ty) * nk / k; k = nk; applySoon();
  adapt(cx, cy, f > 1, atFloor);
}
/** Unfold on the way in, fold on the way out; thresholds differ so the view never flickers between states. */
function adapt(cx, cy, zoomingIn, atFloor) {
  const th = thingAt(cx, cy);
  if (zoomingIn) {
    if (S.mode === 'overview' && th?.kind === 'tile' && frac(th.rect) > 0.5) {
      const id = th.node.ev?.id || th.node.members[0].id;
      relayoutAnchored(id, () => { S.mode = 'detail'; $('back').hidden = false; render(); });
      return;
    }
    if (S.mode === 'detail' && th?.kind === 'card') {
      const n = th.node;
      if (n.ev.stages.length && !n.ev.external && !S.expanded.has(n.id) && frac(th.rect) > 0.55) {
        S.autoExpanded.add(n.id);
        relayoutAnchored(n.id, () => { S.expanded.add(n.id); render(); });
      }
    }
    return;
  }
  if (S.mode !== 'detail') return;
  for (const id of [...S.autoExpanded]) {
    const n = S.lay.nodes.find((x) => x.id === id);
    if (!S.expanded.has(id)) { S.autoExpanded.delete(id); continue; }
    if (n && frac(n) < 0.35) { S.autoExpanded.delete(id); relayoutAnchored(id, () => { S.expanded.delete(id); render(); }); }
  }
  const n = thingAt(cx, cy)?.node || nodeAt(cx, cy);
  if (n && (atFloor || frac({ w: n.cw, h: n.cardH }) < 0.12)) {
    relayoutAnchored(n.id, () => { S.mode = 'overview'; $('back').hidden = true; render(); });
  }
}
let anim = null;
function flyTo(nk, ntx, nty, ms = 650) {
  cancelAnimationFrame(anim);
  const k0 = k, x0 = tx, y0 = ty, t0 = performance.now();
  const ease = (p) => 1 - Math.pow(1 - p, 3);
  const frame = (now) => {
    const p = Math.min(1, (now - t0) / ms), e = ease(p);
    k = k0 + (nk - k0) * e; tx = x0 + (ntx - x0) * e; ty = y0 + (nty - y0) * e; apply();
    if (p < 1) anim = requestAnimationFrame(frame);
  };
  anim = requestAnimationFrame(frame);
}
function flyToEvents(ids, maxK = 1.2) {
  const set = new Set(ids);
  const ns = S.lay.nodes.filter((n) => set.has(n.id) || n.members?.some((m) => set.has(m.id)));
  if (!ns.length) return;
  const x0 = Math.min(...ns.map((n) => n.x)), y0 = Math.min(...ns.map((n) => n.y));
  const x1 = Math.max(...ns.map((n) => n.x + n.w)), y1 = Math.max(...ns.map((n) => n.y + n.h));
  const right = drawer.hidden ? 0 : drawerW() + 16;
  const W = innerWidth - 120 - right, H = innerHeight - 200;
  const nk = Math.min(maxK, W / (x1 - x0 + 80), H / (y1 - y0 + 80));
  flyTo(nk, 60 + (W - (x1 - x0) * nk) / 2 - x0 * nk, 140 + (H - (y1 - y0) * nk) / 2 - y0 * nk);
}
stage.addEventListener('wheel', (e) => { e.preventDefault(); stopTour(); cancelAnimationFrame(anim); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
stage.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; stopTour(); cancelAnimationFrame(anim); drag.on = true; drag.moved = 0; drag.last = [e.clientX, e.clientY]; stage.classList.add('drag'); stage.setPointerCapture(e.pointerId); });
stage.addEventListener('pointermove', (e) => { if (!drag.on) return; const dx = e.clientX - drag.last[0], dy = e.clientY - drag.last[1]; drag.moved += Math.abs(dx) + Math.abs(dy); tx += dx; ty += dy; drag.last = [e.clientX, e.clientY]; applySoon(); });
let lastClick = { id: null, t: 0 };
stage.addEventListener('pointerup', (e) => {
  drag.on = false; stage.classList.remove('drag');
  if (drag.moved >= 5) return;
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  const tg = hit?.closest('[data-toggle]');
  if (tg) { const id = tg.getAttribute('data-toggle'); S.autoExpanded.delete(id); return toggleExpand(id); }
  const pick = hit?.closest('[data-pick]');
  if (pick && S.pickem) return togglePick(JSON.parse(pick.getAttribute('data-pick')));
  const tile = hit?.closest('.tile');
  if (tile) { const n = S.lay.nodes.find((x) => x.id === tile.getAttribute('data-id')); const id = n.ev?.id || n.members[0].id; setMode('detail', e.clientX, e.clientY, id); clearHL(); if (n.ev) openEvent(id); flyToEvents(n.ev ? [id] : n.members.map((m) => m.id), 1.1); return; }
  const team = hit?.closest('[data-team]');
  if (team) return follow(team.getAttribute('data-team') === S.follow ? null : team.getAttribute('data-team'));
  const card = hit?.closest('.card');
  if (card) {
    const id = card.getAttribute('data-id');
    const now = performance.now();
    if (lastClick.id === id && now - lastClick.t < 350) toggleExpand(id); else openEvent(id);
    lastClick = { id, t: now };
  }
});

/* ---------- status strip: one line on where the season stands ---------- */
function goOverview() { stopTour(); drawer.hidden = true; setMode('overview'); fitAll(); setHash(); }
function renderStrip() {
  const d = S.data, now = S.replay ? S.replay.t : Date.now();
  const evs = d.events.filter((e) => !e.external);
  const champ = evs.find((e) => e.kind === 'champions');
  const live = evs.filter((e) => e.status === 'live' && e.kind !== 'points');
  const next = evs.filter((e) => e.status === 'upcoming' && e.sdate).sort((a, b) => a.sdate.localeCompare(b.sdate))[0];
  const days = next ? Math.ceil((Date.parse(next.sdate) - now) / 864e5) : 0;
  const parts = [];
  if (champ?.winner) parts.push(`<b class="gold" data-sfollow="${esc(champ.winner)}">★ ${esc(champ.winner)}</b> <span class="muted">champion</span>`, `<button data-sact="road">Road to the title</button>`, `<button data-sact="replay">Replay</button>`);
  else {
    if (live.length > 2) parts.push(`<span class="live">●</span> <a data-sact="next">${live.length} live</a>`);
    else if (live.length) parts.push(`<span class="live">● Live:</span> ${live.map((e) => `<a data-sev="${esc(e.id)}">${esc(e.short)}</a>`).join(', ')}`);
    if (next) parts.push(`<span class="nx">Next <a data-sev="${esc(next.id)}" title="${esc(next.short)}">${esc(next.short)}</a></span> <span class="muted">${days > 0 ? `in ${days}d` : 'starting'}</span>`);
    parts.push(`<button data-sact="next">What's next</button>`);
  }
  $('strip').innerHTML = parts.join('<span class="sep"></span>');
}
$('strip').addEventListener('click', (e) => {
  const a = e.target.closest('[data-sact]');
  if (a) return ({ road: roadToTitle, replay: startReplay, next: () => { $('panel').hidden = false; renderPanel(); } })[a.getAttribute('data-sact')]();
  const ev = e.target.closest('[data-sev]'); if (ev) { const id = ev.getAttribute('data-sev'); setMode('detail', innerWidth / 2, innerHeight / 2, id); flyToEvents([id], 0.8); openEvent(id); return; }
  const f = e.target.closest('[data-sfollow]'); if (f) follow(f.getAttribute('data-sfollow'), { fly: true });
});

/* ---------- header controls ---------- */
$('zIn').onclick = () => stopTour() || zoomAt(1.3, innerWidth / 2, innerHeight / 2);
$('zOut').onclick = () => stopTour() || zoomAt(1 / 1.3, innerWidth / 2, innerHeight / 2);
$('zFit').onclick = () => { stopTour(); cancelAnimationFrame(anim); fitAll(); };
$('back').onclick = goOverview;
$('menuBtn').onclick = (e) => { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; };
addEventListener('click', (e) => { if (!e.target.closest('.menuwrap')) $('menu').hidden = true; });
$('menu').addEventListener('click', (e) => { if (e.target.closest('button')) $('menu').hidden = true; });
$('tNext').onclick = () => { $('panel').hidden = !$('panel').hidden; renderPanel(); };
$('tReplay').onclick = () => stopTour() || (S.replay ? stopReplay() : startReplay());
$('tPick').onclick = (e) => {
  S.pickem = !S.pickem; e.currentTarget.setAttribute('aria-pressed', S.pickem);
  if (S.pickem && S.mode === 'overview') setMode('detail');
  const keep = { k, tx, ty }; render(); k = keep.k; tx = keep.tx; ty = keep.ty; apply(); updatePickBar();
};
/** Best team for what was typed: exact name, then a name starting with it, then a name containing it. */
function matchTeam(v) {
  const q = v.trim().toLowerCase(); if (!q) return null;
  const teams = allTeams(S.raw);
  return teams.find((x) => x.toLowerCase() === q) || teams.find((x) => x.toLowerCase().startsWith(q)) || teams.find((x) => x.toLowerCase().includes(q)) || null;
}
const followInput = $('followInput');
followInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const t = matchTeam(followInput.value);
  if (t) { follow(t, { fly: true }); followInput.blur(); } else followInput.classList.add('nomatch');
});
// picking a suggestion from the list fills the box in one step (no keystroke): follow straight away
followInput.addEventListener('input', (e) => {
  followInput.classList.remove('nomatch');
  if (e.inputType && e.inputType !== 'insertReplacementText') return;
  const t = allTeams(S.raw).find((x) => x === followInput.value);
  if (t) { follow(t, { fly: true }); followInput.blur(); }
});
followInput.addEventListener('change', () => { const t = allTeams(S.raw).find((x) => x === followInput.value); if (t && t !== S.follow) follow(t, { fly: true }); });
$('followClear').onclick = () => follow(null, { open: false });
$('about').onclick = () => showDrawer(`<h2>About this tree</h2>
  <p>Every event, slot and result comes from <a href="https://liquipedia.net/valorant/Main_Page" target="_blank" rel="noopener">Liquipedia</a>: participant lists say where each team qualified from, prize pools say which places qualify where, and brackets and standings are read from the rendered pages. It rebuilds itself on a schedule, so new pages, formats and results appear without code changes.</p>
  <p><b>Getting around.</b> Zoomed out you see the season as tiles; zoom in (or click a tile) for every team and slot. Double-click a regional event to unfold its bracket in place. Click any team to follow it through the season.</p>
  <p>Events Riot has announced but Liquipedia has no page for yet have dashed outlines, and formats Riot hasn't published yet are drawn in their most likely shape and marked <b>LIKELY FORMAT</b>; the real bracket replaces them as soon as Liquipedia has it.</p>
  <p class="muted">${esc(S.raw.attribution)}. Generated ${esc(new Date(S.raw.generated).toUTCString())}.</p>
  ${S.raw.sources.length ? `<p><b>Announcement sources</b></p><ul>${S.raw.sources.map(([t, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ul>` : ''}`);
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === '0') fitAll();
  if (e.key === '/') { e.preventDefault(); $('followInput').focus(); }
  if (e.key === ' ' && S.replay) { e.preventDefault(); playReplay(!S.replay.playing); }
  if (e.key === 'Escape') {
    if (!$('modal').hidden) $('modal').hidden = true;
    else if (!drawer.hidden) { drawer.hidden = true; markSelected(); setHash(); }
    else if (!$('panel').hidden) $('panel').hidden = true;
    else if (S.mode === 'detail') goOverview();
  }
});
addEventListener('resize', () => { fitAll(); });

/* ---------- links: #2026, #2026/team/LOUD, #2026/event/<id> ---------- */
function setHash() {
  if (!S.raw) return;
  let h = `#${S.raw.season}`;
  if (S.follow) h += `/team/${encodeURIComponent(S.follow)}`;
  else if (!drawer.hidden && S.openEvent) h += `/event/${encodeURIComponent(S.openEvent)}`;
  history.replaceState(null, '', h);
}
function readHash() {
  const [season, kind, ...rest] = location.hash.slice(1).split('/');
  return { season: Number(season) || null, kind, value: rest.length ? decodeURIComponent(rest.join('/')) : null };
}

// a link pasted or typed into an open tab (setHash uses replaceState, so our own updates don't land here)
addEventListener('hashchange', () => {
  const deep = readHash();
  if (deep.season && deep.season !== S.raw?.season) { $('season').value = deep.season; load(deep.season, deep); return; }
  if (deep.kind === 'team' && deep.value) follow(deep.value, { fly: true });
  else if (deep.kind === 'event' && deep.value) { setMode('detail', innerWidth / 2, innerHeight / 2, deep.value); openEvent(deep.value); }
});

/* ---------- boot ---------- */
async function fetchSeason(season) {
  const res = await fetch(`data/${season}.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`no data for ${season}`);
  return res.json();
}
async function load(season, deep = null, preloaded = null) {
  S.raw = (await preloaded) || await fetchSeason(season); S.data = S.raw;
  S.expanded = new Set(); S.autoExpanded = new Set(); S.follow = null; S.replay = null; clearInterval(replayTimer); $('replay').hidden = true;
  S.picks = JSON.parse(localStorage.getItem(`vct-picks-${season}`) || '{}');
  $('seasonTitle').textContent = S.raw.season;
  const evs = S.raw.events.filter((e) => !e.external);
  const done = evs.filter((e) => e.status === 'done').length;
  const champ = evs.find((e) => e.kind === 'champions');
  $('subtitle').textContent = `${evs.length} events · ${done} finished · data from Liquipedia, updated ${new Date(S.raw.generated).toUTCString().slice(5, 22)} UTC`;
  $('teamlist').innerHTML = allTeams(S.raw).map((t) => `<option value="${esc(t)}">`).join('');
  drawer.hidden = true;
  S.mode = 'overview'; $('back').hidden = true;
  render(); fitAll(); updatePickBar(); renderPanel(); renderStrip();
  if (deep?.kind === 'team' && deep.value && allTeams(S.raw).includes(deep.value)) follow(deep.value, { fly: true });
  else if (deep?.kind === 'event' && deep.value) { setMode('detail', innerWidth / 2, innerHeight / 2, deep.value); openEvent(deep.value); }
  if (!S.follow) followInput.value = '';
  setHash();
}
(async () => {
  try {
    const boot = window.__boot; // requests index.html already started
    const idx = boot ? await boot.idx : await (await fetch('data/index.json', { cache: 'no-cache' })).json();
    const sel = $('season');
    sel.innerHTML = idx.seasons.slice().reverse().map((s) => `<option>${s}</option>`).join('');
    const deep = readHash();
    const want = idx.seasons.includes(deep.season) ? deep.season : Math.max(...idx.seasons);
    sel.value = want; sel.onchange = () => load(sel.value, S.follow ? { kind: 'team', value: S.follow } : null);
    const early = boot && await boot.data.catch(() => null);
    await load(want, deep, early && early[0] === want ? Promise.resolve(early[1]).catch(() => null) : null);
  } catch (err) {
    console.error(err);
    document.body.insertAdjacentHTML('beforeend', `<div class="empty">Could not load season data (${esc(err.message)}).</div>`);
  }
})();
