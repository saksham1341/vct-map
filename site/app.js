import { K, layoutSeason, blockLayout, ordinal, teamColor, fmtDate, range, F_MD } from './layout.js';
import { agentRole, agentCode, ROLE_COLOR } from './agents.js';
import { applyPatch } from './patch.js';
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
const F_MON = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
const F_MONL = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
const F_DMY = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const F_LOCAL = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const MONS = Array.from({ length: 12 }, (_, m) => F_MON.format(Date.UTC(2001, m, 1)).toUpperCase());
const MONSL = Array.from({ length: 12 }, (_, m) => F_MONL.format(Date.UTC(2001, m, 1)).toUpperCase());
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
  raw: null, data: null, lay: null, follow: null, pickem: false, picks: {}, replay: null, // replay = { t, playing, span }
  // what is unfolded: event id -> level (1 card, 2 card with stages), group id -> 1; match keys showing their maps
  fold: new Map(), maps: new Set(),
  auto: new Map(), // unfolds zooming made (key -> {type, id, prev}); zooming back out folds them again
  step: null, // following a team: { team, ids (its events in date order), i }
};
const svg = $('svg'), vp = $('vp');
let k = 1, tx = 0, ty = 0;
let WORLD = { x: 0, y: 0, w: 1, h: 1 };
let byIdFor = null, byIdMap = null; // events by id, rebuilt only when S.data is replaced
const byId = () => (byIdFor === S.data ? byIdMap : (byIdFor = S.data, byIdMap = new Map(S.data.events.map((e) => [e.id, e]))));

/** "1 event", "3 events". */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ---------- stage blocks (inside event cards) ---------- */
/** A text element made of differently styled runs: [[text, attrs], ...]. */
function runs(p, x, y, parts, a = {}) {
  const t = el('text', { x, y, ...a }, p);
  for (const [str, at] of parts) { const s2 = el('tspan', at || {}, t); s2.textContent = str; }
  return t;
}
const tip = (g, s2) => { const t = el('title', {}, g); t.textContent = s2; };
/** An unfolded match's maps: name + score, then per team its lineup (role-coloured agent chips) and rounds per half. */
function drawMaps(mg, m, mx, my) {
  m.node.maps.forEach((map, i) => {
    const y0 = my + K.MROW * 2 + K.MAPTOP + i * K.MAPH;
    el('line', { x1: mx + 6, x2: mx + m.w - 6, y1: y0 - 2, y2: y0 - 2, stroke: 'var(--hair)' }, mg);
    const played = map.scores[0] != null && map.scores[1] != null;
    txt(mg, mx + 8, y0 + 11, fit(map.name, m.w - 60, 6.2), { 'font-size': 10.5, class: 'disp', fill: played ? 'var(--bone)' : 'var(--muted)' });
    if (played) {
      const sc = (t) => [String(map.scores[t]), { fill: map.winner === t ? 'var(--bone)' : 'var(--muted)', 'font-weight': map.winner === t ? 700 : 500 }];
      runs(mg, mx + m.w - 8, y0 + 11, [sc(0), ['–', { fill: 'var(--faint)' }], sc(1)], { 'font-size': 10.5, class: 'mono', 'text-anchor': 'end' });
    } else txt(mg, mx + m.w - 8, y0 + 11, 'not played', { 'font-size': 8, class: 'mono', 'text-anchor': 'end', fill: 'var(--faint)' });
    [0, 1].forEach((t) => {
      const cy = y0 + 21 + t * 13, won = map.winner === t, team = m.node.opps[t]?.team;
      if (team) el('circle', { cx: mx + 10, cy: cy + 0.5, r: 2.2, fill: teamColor(team) }, mg);
      map.agents[t].slice(0, 5).forEach((a, j) => {
        const c = ROLE_COLOR[agentRole(a)], cx = mx + 16 + j * 19;
        const ag = el('g', { class: 'agent' }, mg);
        el('rect', { x: cx, y: cy - 4.5, width: 17, height: 10, fill: c, 'fill-opacity': won ? 0.22 : 0.12, stroke: c, 'stroke-opacity': won ? 0.9 : 0.45, 'stroke-width': 0.6 }, ag);
        txt(ag, cx + 8.5, cy + 3, agentCode(a), { 'font-size': 6.2, class: 'mono', 'text-anchor': 'middle', fill: c, 'fill-opacity': won ? 1 : 0.7 });
        tip(ag, `${a}${agentRole(a) ? ` · ${agentRole(a)}` : ''}`);
      });
      const hs = map.halves[t];
      if (hs.length) {
        const side = (h) => [String(h.n), { fill: h.side === 'atk' ? 'var(--red)' : 'var(--win)', 'fill-opacity': won ? 1 : 0.6 }];
        const parts = [side(hs[0]), [' ', {}], ...(hs[1] ? [side(hs[1])] : [])];
        const ot = hs.slice(2).reduce((a, h) => a + h.n, 0);
        if (hs.length > 2) parts.push([` +${ot}`, { fill: 'var(--muted)' }]);
        const ht = runs(mg, mx + m.w - 8, cy + 3, parts, { 'font-size': 8.4, class: 'mono', 'text-anchor': 'end' });
        tip(ht, hs.map((h, k2) => `${k2 >= 2 ? 'overtime ' : ''}${h.side === 'atk' ? 'attack' : 'defense'} ${h.n}`).join(' · '));
      }
    });
  });
}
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
    const a = { x: x + l.from.x + l.from.w, y: y + l.from.y + K.MROW }, c = { x: x + l.to.x, y: y + l.to.y + K.MROW };
    const mx = (a.x + c.x) / 2;
    // the wire carries the team that went from one match to the next, so following/hovering that team lights it
    const next = new Set(l.to.node.opps.map((o) => o.team).filter(Boolean));
    const went = l.from.node.opps.map((o) => o.team).filter((t) => t && next.has(t));
    el('path', { class: 'edge inner wire', d: `M${a.x},${a.y} H${mx} V${c.y} H${c.x}`, 'data-team': went.length === 1 ? went[0] : null }, b);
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
    } else if (m.node.maps?.length) {
      // the match's maps fold out below it
      const key = matchKey(ev.id, si, m.path);
      const tg = el('g', { class: 'mapsbtn', 'data-maps': key }, mg);
      el('rect', { x: mx + m.w - 76, y: my - 13, width: 76, height: 13, fill: 'transparent' }, tg);
      txt(tg, mx + m.w, my - 3, `${m.node.bestOf ? `Bo${m.node.bestOf} · ` : ''}${m.open ? '▾' : '▸'} ${m.node.maps.length} MAP${m.node.maps.length > 1 ? 'S' : ''}`, { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end' });
    } else if (m.node.bestOf) txt(mg, mx + m.w, my - 3, `Bo${m.node.bestOf}`, { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end', fill: 'var(--faint)' });
    if (m.open) drawMaps(mg, m, mx, my);
  }
  return b;
}

/* ---------- main render ---------- */
function render() {
  const bg = $('bg'), ge = $('edges'), gn = $('nodes');
  bg.replaceChildren(); ge.replaceChildren(); gn.replaceChildren();
  teamIdx = null; nodeIdx = null; hovered = null; marked.hl.clear(); marked.fl.clear(); marked.hla.clear(); svg.classList.remove('dim');
  S.lay = layoutSeason(S.data, { fold: S.fold, maps: S.maps });
  const L = S.lay;
  $('back').hidden = !unfolded();
  L.lanes.forEach((l, i) => el('rect', { x: -400, y: l.y, width: L.width + 800, height: l.h, fill: l.region == null ? 'var(--lane-int)' : i % 2 ? 'var(--lane-b)' : 'var(--lane-a)' }, bg));
  for (const m of L.scale.months) el('line', { x1: m.x, x2: m.x, y1: 0, y2: L.height, class: m.month === 0 ? 'mline year' : 'mline' }, bg);
  el('line', { x1: L.scale.gutter - 30, x2: L.scale.gutter - 30, y1: 0, y2: L.height, class: 'mline gutter' }, bg);
  drawToday(bg);
  for (const l of L.links) {
    const { a, b } = l;
    const dx = Math.max(50, (b.x - a.x) * 0.5);
    // a line touching a tile carries every slot between the two boxes: thicker the more it carries
    const width = l.thick ? (l.edge.kind === 'qual' ? 2 + Math.log2(l.count + 1) * 1.6 : 2) : null;
    const p = el('path', { d: `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`,
      class: `edge ${l.edge.kind}${l.edge.planned ? ' planned' : ''}${l.major ? ' major' : ''}${l.thick ? ' thick' : ''}`, 'stroke-width': width }, l.inner ? null : ge);
    l.el = p;
  }
  for (const n of L.nodes) (n.kind === 'card' ? drawCard : drawTile)(gn, n);
  // a team's path inside an unfolded card goes on the card's own background (the edge layer sits under the card body)
  const cardOf = new Map(L.nodes.map((n) => [n.id, n]));
  for (const l of L.links) if (l.inner) { const host = cardOf.get(l.from)?.el; host?.insertBefore(l.el, host.querySelector('.stripe')?.nextSibling ?? null); }
  const pad = 60;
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

const unfolded = () => S.fold.size > 0 || S.maps.size > 0;
function drawTile(gn, n) {
  {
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
      return;
    }
    const [chip, chipC] = statusChip(ev);
    txt(g, n.x + n.w - 16, n.y + n.h - 14, chip, { 'font-size': 14 * f, class: 'mono', 'text-anchor': 'end', fill: chipC });
    const fill = { title: null, meta: 'var(--muted)', winner: champ ? 'var(--gold)' : 'var(--bone)', out: 'var(--bone-2)', pts: 'var(--pts)' };
    for (const ln of n.text.lines) {
      const a = { 'font-size': ln.size, fill: fill[ln.role] ?? undefined };
      if (ln.role === 'title') a.class = 'disp';
      if (ln.role === 'winner') Object.assign(a, { 'font-weight': 700, class: 'winner-t' });
      const host = ln.team ? el('g', { 'data-team': ln.team }, g) : g;
      txt(host, n.x + 24, n.y + ln.y, ln.text, a);
    }
  }
}

function drawCard(gn, n) {
  {
    const ev = n.ev;
    const g = el('g', { class: `card node${ev.planned ? ' planned' : ''}${ev.external ? ' external' : ''}`, 'data-id': ev.id }, gn);
    n.el = g;
    el('path', { class: 'body', d: notch(n.x, n.y, n.cw, n.cardH, 12) }, g);
    el('rect', { class: 'stripe', x: n.x, y: n.y, width: 4, height: n.cardH, fill: color(ev.region) }, g);
    const champ = ev.kind === 'champions';
    if (champ) g.classList.add('champ');
    if (n.span) el('rect', { class: 'span', x: n.span.x0, y: n.y + n.cardH - 3, width: Math.max(2, n.span.x1 - n.span.x0), height: 3, fill: color(ev.region) }, g);
    const canExpand = ev.stages.length > 0 && !ev.external;
    txt(g, n.x + 14, n.y + 21, (canExpand ? (n.level >= 2 ? '▾ ' : '▸ ') : '') + fit(ev.short, n.cw - 80, 7.4), { 'font-size': 15, class: 'disp' });
    // dates + city beside the buttons; when both don't fit, the dates alone (the city is in the panel)
    const metaW = (n.level >= 2 ? K.W : n.cw) - (canExpand ? 150 : 74), full = [range(ev), ev.city].filter(Boolean).join(' · ');
    txt(g, n.x + 14, n.y + 38, fit(full.length * 5.9 <= metaW ? full : range(ev), metaW, 5.9), { 'font-size': 10.5, fill: 'var(--muted)' });
    // header buttons, right-aligned (an unfolded card: at the end of the entrants column, next to the title)
    const open = n.level >= 2;
    let bx = n.x + (open ? K.W : n.cw) - 8;
    const button = (label, w, attr) => { bx -= w; const bt = el('g', { class: 'xbtn', ...attr }, g); el('rect', { x: bx, y: n.y + 27, width: w, height: 16 }, bt); txt(bt, bx + w / 2, n.y + 38.5, label, { 'font-size': 9, class: 'mono', 'text-anchor': 'middle' }); bx -= 4; };
    if (canExpand) button(open ? 'COLLAPSE' : 'EXPAND', open ? 74 : 60, { 'data-toggle': ev.id });
    button('FOLD', 42, { 'data-fold': ev.id });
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
// team -> every element that names it plus every box enclosing it (match, stage block, card, tile). Marking the
// whole chain matters: fading applies per nested box, so an unmarked enclosing box would fade its team rows too.
let teamIdx = null;
function teamEls(team) {
  if (!teamIdx) {
    teamIdx = new Map();
    const nodesEl = $('nodes');
    for (const n of svg.querySelectorAll('[data-team]')) {
      const t = n.getAttribute('data-team');
      if (!teamIdx.has(t)) teamIdx.set(t, new Set());
      const set = teamIdx.get(t);
      set.add(n);
      for (let x = n.parentElement; x && x !== nodesEl && x !== svg; x = x.parentElement) if (x.classList.contains('node')) set.add(x);
    }
  }
  return teamIdx.get(team) || [];
}
const marked = { hl: new Set(), fl: new Set(), hla: new Set() }; // hla: the box being hovered, shown whole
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
  for (const n of teamEls(team)) mark('fl', n);
  const ids = eventsOfTeam(team);
  for (const n of S.lay.nodes) if ((n.ev && ids.has(n.ev.id)) || n.members?.some((m) => ids.has(m.id))) mark('fl', n.el);
  for (const l of S.lay.links) if (l.teams?.has(team)) mark('fl', l.el);
}
function follow(team, { open = true, ids = null } = {}) {
  if (team && team === S.follow && !ids) { if (open) openTeam(team); return; } // already following: just bring its tab back
  S.follow = team || null;
  $('followInput').value = team || '';
  $('followClear').hidden = !team;
  S.step = team ? { team, ids: ids || teamSeason(S.data, team).events.map((r) => r.id), i: -1 } : null;
  renderSteps();
  applyFollow();
  setHash();
  if (team && open) openTeam(team);
}
/* Step along a followed team's season: ◀ ▶ (or ← →) move to its previous / next event; nothing moves on its own. */
function renderSteps() {
  const st = S.step;
  $('steps').hidden = !st || !st.ids.length;
  if (!st || !st.ids.length) return;
  const ev = st.i >= 0 ? byId().get(st.ids[st.i]) : null;
  $('stepLabel').textContent = ev ? `${st.i + 1}/${st.ids.length} · ${ev.short}` : plural(st.ids.length, 'event');
  $('stepLabel').title = `Open ${st.team}'s panel`;
  $('stepPrev').disabled = st.i <= 0; $('stepNext').disabled = st.i >= st.ids.length - 1;
}
function stepTo(i) {
  const st = S.step; if (!st || !st.ids.length) return;
  st.i = Math.max(0, Math.min(st.ids.length - 1, i));
  const id = st.ids[st.i];
  unfoldEvent(id, 1, true);
  openEvent(id);
  flyToEvents([id], 0.9);
  renderSteps();
}
$('stepLabel').onclick = () => S.follow && openTeam(S.follow);
$('stepPrev').onclick = () => S.step && stepTo(S.step.i < 0 ? S.step.ids.length - 1 : S.step.i - 1);
$('stepNext').onclick = () => S.step && stepTo(S.step.i + 1);

/* ---------- transient hover highlight ---------- */
let hovered = null; // what is highlighted now ('t:'+team or 'n:'+id): moving within it changes nothing
function clearHL() { hovered = null; svg.classList.remove('dim'); unmarkAll('hl'); unmarkAll('hla'); }
function hlTeam(team) {
  clearHL(); hovered = 't:' + team; svg.classList.add('dim');
  for (const n of teamEls(team)) mark('hl', n);
  for (const l of S.lay.links) if (l.teams?.has(team)) mark('hl', l.el);
}
function hlNode(id) {
  clearHL(); hovered = 'n:' + id; svg.classList.add('dim');
  const byNode = nodeIndex();
  const n = byNode.get(id); if (!n) return;
  mark('hl', n.el); mark('hla', n.el);
  // its links to other events; the lines inside an open card stay as they are (the card is shown whole)
  for (const l of S.lay.links) if (!l.inner && (l.from === id || l.to === id)) {
    mark('hl', l.el);
    mark('hl', byNode.get(l.from === id ? l.to : l.from)?.el);
  }
  $('nodes').querySelectorAll(`.blk[data-ev="${CSS.escape(id)}"]`).forEach((b) => { mark('hl', b); b.querySelectorAll('.match').forEach((m) => mark('hl', m)); });
}
let nodeIdx = null;
const nodeIndex = () => nodeIdx || (nodeIdx = new Map(S.lay.nodes.map((x) => [x.id, x])));
/** Highlight what the pointer is over (a team row, else its card / tile); nothing under it clears the highlight. */
function hoverAt(target) {
  const t = target?.closest?.('[data-team]');
  if (t && $('nodes').contains(t)) { const key = 't:' + t.getAttribute('data-team'); return key === hovered ? undefined : hlTeam(t.getAttribute('data-team')); }
  const c = target?.closest?.('.card,.tile');
  if (c && $('nodes').contains(c)) { if ('n:' + c.getAttribute('data-id') !== hovered) hlNode(c.getAttribute('data-id')); return; }
  if (hovered) clearHL();
}
// while dragging, hover is held (the map moves under a still pointer; past the map's edge it would flicker)
$('nodes').addEventListener('mouseover', (e) => { if (!drag.on) hoverAt(e.target); });
// pressing on the map captures the pointer, which reads as leaving every box: keep the highlight through a drag
$('nodes').addEventListener('mouseleave', () => { if (!drag.on) clearHL(); });

/* ---------- drawer: event + team ---------- */
const drawer = $('drawer');
/** Panel markup with its first heading and the close button in a sticky header that condenses once you scroll. */
function withHead(closeAct, html) {
  const m = html.match(/^\s*<(h2|h3)>([\s\S]*?)<\/\1>/);
  const head = m ? `<${m[1]}>${m[2]}</${m[1]}>` : '';
  return `<div class="phead">${head}<button class="x" data-act="${closeAct}" aria-label="Close">✕</button></div><div class="pbody">${m ? html.slice(m[0].length) : html}</div>`;
}
for (const p of [drawer, $('panel')]) p.addEventListener('scroll', () => p.classList.toggle('scrolled', p.scrollTop > 6), { passive: true });
/* ---------- drawer tabs: any number of events / teams open side by side; opening one that is open switches to it ---------- */
const tabs = []; // { key: 'ev:<id>' | 'team:<name>' | 'about', label (html), html, rerender, scroll }
let activeTab = null;
const tabOf = (key) => tabs.find((t) => t.key === key);
/** Open (or refresh) a tab and show it. `rerender` rebuilds it from current data when it is shown again. */
function showTab(key, label, html, rerender = null) {
  const cur = tabOf(activeTab);
  let t = tabOf(key);
  if (cur && cur !== t) cur.scroll = drawer.scrollTop;
  if (!t) tabs.push(t = { key, scroll: 0 });
  Object.assign(t, { label, html, rerender });
  const switching = activeTab !== key;
  activeTab = key;
  paintDrawer(switching ? t.scroll : drawer.scrollTop);
}
function paintDrawer(scroll = 0) {
  const t = tabOf(activeTab);
  S.openEvent = t?.key.startsWith('ev:') ? t.key.slice(3) : null;
  if (!t) { drawer.hidden = true; drawer.replaceChildren(); markSelected(); setHash(); return; }
  const strip = tabs.length > 1 ? `<div class="tabs" role="tablist">${tabs.map((x) => `<span class="tab${x.key === activeTab ? ' on' : ''}" role="tab" aria-selected="${x.key === activeTab}" data-act="tab" data-v="${esc(x.key)}">${x.label}<i data-act="tabclose" data-v="${esc(x.key)}" title="Close tab" aria-label="Close tab">✕</i></span>`).join('')}</div>` : '';
  drawer.classList.toggle('hastabs', tabs.length > 1);
  drawer.innerHTML = strip + withHead('close', t.html);
  drawer.hidden = false;
  drawer.scrollTop = scroll; drawer.classList.toggle('scrolled', scroll > 6);
  drawer.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  markSelected(); setHash();
}
function activateTab(key) {
  const cur = tabOf(activeTab), t = tabOf(key); if (!t) return;
  if (cur && cur !== t) cur.scroll = drawer.scrollTop;
  if (t.rerender) { activeTab = null; t.rerender(); } else { activeTab = key; paintDrawer(t.scroll); }
}
function closeTab(key = activeTab) {
  const i = tabs.findIndex((t) => t.key === key); if (i < 0) return;
  tabs.splice(i, 1);
  if (activeTab !== key) return paintDrawer(drawer.scrollTop);
  activeTab = null;
  const next = tabs[Math.min(i, tabs.length - 1)];
  if (next) activateTab(next.key); else paintDrawer();
}
function closeAllTabs() { tabs.length = 0; activeTab = null; paintDrawer(); }
/** Re-render the shown tab from current data (replay, folding), keeping its scroll position. */
function refreshTab() { const t = tabOf(activeTab); if (t?.rerender && !drawer.hidden) t.rerender(); }
drawer.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]'); if (!a) return;
  e.preventDefault(); // links are href="#": keep the address on what is open
  const v = a.getAttribute('data-v');
  ({
    close: () => closeTab(),
    tab: () => activateTab(v),
    tabclose: () => closeTab(v),
    expand: () => toggleExpand(v),
    stages: () => openBracket(v),
    follow: () => follow(v),
    event: () => { flyToEvents([v]); openEvent(v); },
    unfollow: () => { const t = S.follow; follow(null); closeTab('team:' + t); },
    road: () => roadToTitle(),
  })[a.getAttribute('data-act')]?.();
});
function openEvent(id) {
  const ev = byId().get(id); if (!ev) return;
  const chips = [ev.region ?? 'International', ev.planned ? 'announced' : ev.status, ev.projectedNote ? 'projected format' : null, ev.tier].filter(Boolean)
    .map((c) => `<span class="chip ${/projected|announced/.test(c) ? 'proj' : c}">${esc(c)}</span>`).join('');
  const kv = [['When', range(ev)], ['Where', [ev.city, ev.country].filter(Boolean).join(', ')], ['Teams', ev.teamCount || ev.entrants.length || '']]
    .filter(([, v]) => v).map(([k2, v]) => `<div><span>${k2}</span><b>${esc(v)}</b></div>`).join('');
  const evs = byId();
  const teamLink = (t) => `<i class="dot" style="background:${teamColor(t)}"></i><a href="#" data-act="follow" data-v="${esc(t)}">${esc(t)}</a>`;
  const quals = ev.places.filter((p) => p.qualifies.length && evs.has(p.qualifies[0])).map((p) => `<div class="qrow"><span class="pl">${ordinal(p.place)}</span><span class="who">${p.team ? teamLink(p.team) : '<span class="muted">to be decided</span>'}</span><span class="to">→ <a href="#" data-act="event" data-v="${esc(p.qualifies[0])}">${esc(evs.get(p.qualifies[0]).short)}</a></span></div>`).join('');
  const podium = (ev.placements || []).slice(0, 4).filter((p) => p.team).map((p) => `<div class="prow"><span class="medal ${medal(p.place)}">${esc(placeLabel(p.place))}</span>${teamLink(p.team)}</div>`).join('');
  const canExpand = ev.stages.length > 0 && !ev.external;
  showTab('ev:' + id, esc(ev.short), `<h2>${esc(ev.name)}</h2><div class="chips">${chips}</div><div class="facts">${kv}</div>
    ${ev.winner ? `<div class="winner" data-act="follow" data-v="${esc(ev.winner)}">★ ${esc(ev.winner)}</div>` : ''}
    <div class="btns">
      ${canExpand ? ((S.fold.get(ev.id) || 0) >= 2 ? `<button data-act="expand" data-v="${esc(ev.id)}">Collapse bracket</button>` : `<button data-act="stages" data-v="${esc(ev.id)}">Open bracket</button>`) : ''}
      ${ev.url ? `<a class="btnlink" href="${esc(ev.url)}" target="_blank" rel="noopener">Liquipedia ↗</a>` : ''}
    </div>
    ${podium ? `<p><b>Final standings</b></p><div class="rows">${podium}</div>` : ''}
    ${quals ? `<p><b>Qualification</b></p><div class="rows">${quals}</div>` : ''}
    ${ev.projectedNote ? `<p>${esc(ev.projectedNote)}</p>` : ''}${ev.notes.map((n) => `<p>${esc(n)}</p>`).join('')}
    ${ev.planned ? '<p class="muted">Liquipedia has no page for this event yet; it is drawn from Riot\'s announcement and fills in automatically once the page exists.</p>' : ''}`, () => openEvent(id));
}
/** "1" -> 1st, "3-4" -> 3rd–4th (Liquipedia place strings). */
function placeLabel(p) {
  const m = String(p ?? '').match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
  return m ? (m[2] ? `${ordinal(+m[1])}–${ordinal(+m[2])}` : ordinal(+m[1])) : String(p ?? '');
}
const medal = (p) => ({ 1: 'm1', 2: 'm2', 3: 'm3' })[String(p ?? '').match(/^\d+/)?.[0]] || '';
/** Wins–losses with a bar; empty when nothing was played. */
const wlBar = (w, l, big = false) => (w + l ? `<span class="wl${big ? ' big' : ''}"><b>${w}–${l}</b><span class="bar"><i style="width:${(100 * w / (w + l)).toFixed(1)}%"></i></span>${big ? `<span class="pct">${Math.round(100 * w / (w + l))}%</span>` : ''}</span>` : '');
function openTeam(team) {
  const s = teamSeason(S.data, team);
  const rows = s.events.map((r) => {
    const ev = byId().get(r.id);
    const res = r.kind === 'points'
      ? `<span class="chip pts">${r.points === 'Q' || r.points == null ? 'qualified on points' : `${esc(r.points)} pts`}</span>`
      : `${r.placement ? `<span class="medal ${medal(r.placement)}">${esc(placeLabel(r.placement))}</span>` : ''}${wlBar(r.w, r.l)}`;
    const q = r.qualified.map((id) => byId().get(id)?.short).filter(Boolean).map((x) => `<span class="qchip">→ ${esc(x)}</span>`).join('');
    return `<div class="srow${r.status === 'live' ? ' live' : ''}"><span class="when">${esc(ev?.sdate ? fmtDate(ev.sdate) : r.sdate ? fmtDate(r.sdate) : '')}</span><div><a href="#" data-act="event" data-v="${esc(r.id)}">${esc(r.short)}</a><div class="meta">${res}${q}</div></div></div>`;
  }).join('');
  const last = s.events.filter((r) => r.kind !== 'points').at(-1);
  const evs = byId();
  const road = s.road.length > 1 ? s.road.map((r, i) => {
    const ev = evs.get(r.id);
    const how = r.via ? `<span class="muted">as ${ordinal(r.via.place)} of ${esc(evs.get(r.via.event)?.short || 'a qualifier')}</span>` : (i === 0 ? '<span class="muted">' + esc(ev?.entrants.find((x) => x.team === team)?.invite ? 'entered as a partner / invited team' : 'started here') + '</span>' : '');
    return `<li><a href="#" data-act="event" data-v="${esc(r.id)}">${esc(ev?.short || r.id)}</a> ${how}</li>`;
  }).join('') : '';
  const target = s.road.length ? evs.get(s.road.at(-1).id)?.short : null;
  showTab('team:' + team, `<i class="dot" style="background:${teamColor(team)}"></i>${esc(team)}`, `<h2><span class="swatch" style="background:${teamColor(team)}"></span>${esc(team)}</h2>
    <div class="chips">${s.champion ? '<span class="chip gold">★ champion</span>' : ''}<span class="chip">${plural(s.events.length, 'event')}</span></div>
    ${s.w + s.l ? `<div class="statline"><span>Series</span>${wlBar(s.w, s.l, true)}</div>` : ''}
    ${last && !s.champion ? `<p class="muted">Season ended at ${esc(last.short)}${last.placement ? ` (${esc(last.placement)})` : ''}.</p>` : ''}
    ${road ? `<p><b>${s.champion ? 'Road to the title' : `How they reached ${esc(target)}`}</b></p><ol class="road">${road}</ol>` : ''}
    <p><b>Season</b></p><div class="season">${rows}</div>
    <div class="btns"><button data-act="unfollow">Stop following</button></div>
    <p class="muted">Series record: every played bracket match plus group-stage match records, each match counted once.</p>`, () => openTeam(team));
}
/** Open an event's bracket in the tree (its card at full depth) and bring it into view: zoom, pan and highlights all apply. */
function openBracket(id) {
  unfoldEvent(id, 2);
  flyToEvents([id], 1.2);
  openEvent(id);
}

/* ---------- folding: every box unfolds / folds on its own, keeping its top-left corner where it was on screen ---------- */
/** Unfold an event to at least `level` (spreading its group tile first). `auto`: zooming out folds it back. */
function unfoldEvent(id, level, auto = false) {
  const g = S.lay.groupOf.get(id);
  const prev = S.fold.get(id) || 0;
  if (prev >= level && !(g && !S.fold.get(g))) return;
  relayoutAnchored(id, () => {
    if (g && !S.fold.get(g)) { S.fold.set(g, 1); if (auto) S.auto.set('grp:' + g, { type: 'grp', id: g }); }
    if (level > prev) { S.fold.set(id, level); if (auto) S.auto.set('ev:' + id, { type: 'ev', id, prev }); else S.auto.delete('ev:' + id); }
    render();
  });
}
/** Set an event's level outright (0 folds it back into a tile). */
function setLevel(id, level) {
  S.auto.delete('ev:' + id);
  relayoutAnchored(id, () => { if (level) S.fold.set(id, level); else S.fold.delete(id); render(); });
  if (!drawer.hidden && S.openEvent === id) openEvent(id);
}
function spreadGroup(gid, auto = false) {
  const n = S.lay.nodes.find((x) => x.id === gid); if (!n) return;
  if (auto) S.auto.set('grp:' + gid, { type: 'grp', id: gid });
  relayoutAnchored(n.members[0].id, () => { S.fold.set(gid, 1); render(); });
}
function toggleExpand(id) {
  const lvl = S.fold.get(id) || 0;
  setLevel(id, lvl >= 2 ? 1 : 2);
  if (activeTab === 'ev:' + id) refreshTab(); // its button flips between open / collapse
}
function toggleMaps(key, auto = false) {
  const id = key.split('|')[0];
  if (auto) S.auto.set('map:' + key, { type: 'map', id: key }); else S.auto.delete('map:' + key);
  relayoutAnchored(id, () => { S.maps.has(key) ? S.maps.delete(key) : S.maps.add(key); render(); });
}
/** Fold one zoom-made unfold back. */
function refold(a) {
  if (a.type === 'ev') { if (a.prev) S.fold.set(a.id, a.prev); else S.fold.delete(a.id); }
  else if (a.type === 'grp') S.fold.delete(a.id);
  else S.maps.delete(a.id);
}
function foldEverything() { S.fold.clear(); S.maps.clear(); S.auto.clear(); }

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
    ${matches.length ? `<h4>Next matches</h4>${matches.map(({ ev, m }) => `<div class="pi" data-pev="${esc(ev.id)}"><b>${m.opps.map((o) => `${o.team ? `<i class="dot" style="background:${teamColor(o.team)}"></i>` : ''}${esc(o.team || o.label || 'TBD')}`).join(' <span class="vs">vs</span> ')}</b><span>${esc(ev.short)} · ${esc(fmtT(m.time))}</span></div>`).join('')}` : ''}
    ${upcoming.length ? `<h4>Next events</h4>${upcoming.map((e) => `<div class="pi" data-pev="${esc(e.id)}"><b>${esc(e.short)}</b><span>${days(e.sdate) > 0 ? `in ${days(e.sdate)} days` : 'starting'} · ${esc(range(e))}</span></div>`).join('')}` : ''}
    ${!champ?.winner && open ? `<p class="muted">${open} qualification slots still open.</p>` : ''}
    ${sc.made ? `<h4>Your picks</h4><p>${sc.made} made · <span class="ok">${sc.right} right</span> · <span class="bad">${sc.wrong} wrong</span></p>` : ''}`);
}
$('panel').addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]');
  if (a) { ({ pclose: () => ($('panel').hidden = true), road: roadToTitle, replay: startReplay })[a.getAttribute('data-act')]?.(); return; }
  const ev = e.target.closest('[data-pev]'); if (ev) { const id = ev.getAttribute('data-pev'); flyToEvents([id]); openEvent(id); return; }
  const f = e.target.closest('[data-pfollow]'); if (f) follow(f.getAttribute('data-pfollow'));
});

/* ---------- road to the title: follow the champion and step along its road (← →) ---------- */
function roadToTitle() {
  const champ = S.data.events.find((e) => e.kind === 'champions');
  if (!champ?.winner) return;
  follow(champ.winner, { open: false, ids: teamSeason(S.data, champ.winner).road.map((r) => r.id) });
  stepTo(0);
}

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
  renderPanel(); renderStrip(); refreshTab();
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
  const firstMonth = floorTo('month', sc.t0);
  for (const t of ticks) {
    const lead = t.ms && t.level !== 'month' && t.level !== 'year' ? 9 // bold "APR 2026"
      : t.level === 'month' && (t.ys || t.t === firstMonth) ? 5 : 0; // bold "2026 JAN"
    t.w = 14 + 7.4 * ((t.level === 'day' ? 2 : t.label.length) + lead);
  }
  const isStart = (t) => t.ms || t.level === 'year';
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
// narrow screens (style.css, same width): the header takes two rows and the drawer is a sheet over the lower part
const NARROW = matchMedia('(max-width:720px)');
const SHEET = 0.55; // share of the screen height the drawer sheet takes (style.css #drawer)
let headH = 56; // the header's height, measured (it wraps on narrow screens); the time axis sits under it
const headEl = document.querySelector('header');
function measureHead() { headH = headEl.offsetHeight; document.documentElement.style.setProperty('--head', `${headH}px`); }
measureHead();
new ResizeObserver(() => { const was = headH; measureHead(); if (headH !== was) apply(); }).observe(headEl);
const drawerW = () => (NARROW.matches ? 0 : Math.min(430, innerWidth - 32)); // = the CSS width; computing it avoids a forced layout per frame
const sheetOpen = () => NARROW.matches && drawer && !drawer.hidden;
/** The free area between the chrome (header + time axis, side or bottom drawer, footer). */
const VIEW = () => ({
  x0: 30, y0: headH + 42,
  x1: innerWidth - 16 - (drawer && !drawer.hidden && !NARROW.matches ? drawerW() + 16 : 0),
  y1: sheetOpen() ? Math.round(innerHeight * (1 - SHEET)) - 8 : innerHeight - 40,
});
// The furthest zoom-out: the whole season, folded, just fits (or fills the screen, when fitting would leave most of it
// empty). An unfolding that makes the map larger (a spread group
// of open qualifiers is tall) doesn't push it further out: the map runs past the view and you pan along it, instead
// of shrinking into a strip with empty space beside it. Zooming out at this level folds everything back.
let baseFor = null, baseWorld = null;
const kFit = () => {
  if (!S.data) return 1;
  if (baseFor !== S.data) { baseFor = S.data; const L0 = layoutSeason(S.data, { fold: new Map(), maps: new Set() }); baseWorld = { w: L0.width + 120, h: L0.height + 120 }; }
  const v = VIEW(), r = (w) => [(v.x1 - v.x0) / w.w, (v.y1 - v.y0) / w.h];
  const fit = (w) => Math.min(...r(w)), fill = (w) => Math.max(...r(w));
  // a screen far narrower than the season (a phone held upright): fitting it all leaves a thin strip; fill the
  // screen instead and pan along the season
  const base = fit(baseWorld) / fill(baseWorld) < 0.5 ? fill(baseWorld) : fit(baseWorld);
  return Math.max(fit(WORLD), base);
};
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
function fitAll() {
  k = kFit();
  // the season runs past the view (narrow screens): start at today, a third of the way in
  const v = VIEW(), x = timeX(S.replay ? S.replay.t : Date.now());
  if (x != null && WORLD.w * k > v.x1 - v.x0) tx = v.x0 + (v.x1 - v.x0) / 3 - x * k;
  apply();
}
/** Share of the view a world-space box takes on screen (its larger dimension). */
function frac(r) { const v = VIEW(); return Math.max((r.w * k) / (v.x1 - v.x0), (r.h * k) / (v.y1 - v.y0)); }
/** Zoom at which a world-space box just fills the view. */
function kFill(r, pad = 0.92) { const v = VIEW(); return pad * Math.min((v.x1 - v.x0) / r.w, (v.y1 - v.y0) / r.h); }
/** The deepest thing under a screen point: a match, a standings table, an event card, a tile or a group tile. */
function thingAt(sx, sy) {
  const wx = (sx - tx) / k, wy = (sy - ty) / k;
  const inR = (r) => wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h;
  for (const n of S.lay.nodes) {
    if (!inR(n)) continue;
    if (n.kind !== 'card') return { node: n, kind: n.kind, rect: n };
    for (const b of n.blocks) {
      const br = { x: b.x, y: b.y, w: b.lay.w, h: b.lay.h };
      if (!inR(br)) continue;
      if (b.stage.type === 'bracket') {
        const m = b.lay.matches.find((m) => inR({ x: b.x + m.x, y: b.y + m.y, w: m.w, h: m.h }));
        if (m) return { node: n, kind: 'match', m, key: matchKey(n.id, b.index, m.path), rect: { x: b.x + m.x, y: b.y + m.y, w: m.w, h: m.h } };
      }
      return { node: n, kind: 'block', rect: br };
    }
    return { node: n, kind: 'card', rect: { x: n.x, y: n.y, w: n.cw, h: n.cardH } };
  }
  return null;
}
/** Re-lay out (fold / unfold) keeping one event's top-left corner at the same place on screen. */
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
/** Unfold one event to its card, put it in the middle of the view at a readable zoom. */
function focusEvent(id, sx = innerWidth / 2, sy = innerHeight / 2) {
  unfoldEvent(id, 1);
  const target = S.lay.nodes.find((n) => n.id === id || n.members?.some((m) => m.id === id));
  k = 0.62;
  if (target) { tx = sx - (target.x + Math.min(target.w, 300) / 2) * k; ty = sy - (target.y + Math.min(target.h, 200) / 2) * k; }
  apply();
}
function zoomAt(f, cx, cy) {
  const th = thingAt(cx, cy);
  let nk = k * f;
  // zoom-in stops once the deepest thing under the cursor fills the view (tiles unfold into cards before that)
  if (f > 1 && th && th.kind !== 'tile' && th.kind !== 'group') nk = Math.min(nk, Math.max(k, kFill(th.rect)));
  nk = Math.max(kFit(), Math.min(12, nk));
  const atFloor = f < 1 && k <= kFit() * 1.0001;
  tx = cx - (cx - tx) * nk / k; ty = cy - (cy - ty) * nk / k; k = nk; applySoon();
  adapt(cx, cy, f > 1, atFloor);
}
/** Where a zoom-made unfold is now (world rect), to decide when zooming out folds it again. */
function autoRect(a) {
  if (a.type === 'map') {
    const id = a.id.split('|')[0], n = S.lay.nodes.find((x) => x.id === id);
    for (const b of n?.blocks || []) for (const m of b.lay.matches || []) if (matchKey(id, b.index, m.path) === a.id) return { w: m.w, h: m.h };
    return null;
  }
  if (a.type === 'grp') {
    const ns = S.lay.nodes.filter((n) => S.lay.groupOf.get(n.id) === a.id);
    if (!ns.length) return null;
    const x0 = Math.min(...ns.map((n) => n.x)), y0 = Math.min(...ns.map((n) => n.y));
    return { w: Math.max(...ns.map((n) => n.x + n.w)) - x0, h: Math.max(...ns.map((n) => n.y + n.h)) - y0 };
  }
  const n = S.lay.nodes.find((x) => x.id === a.id);
  return n && n.kind === 'card' ? (n.open ? n : { w: n.cw, h: n.cardH }) : null;
}
// fold back once a zoom-made unfold takes less than this share of the view (below the share that unfolded it)
const REFOLD = { ev: 0.2, ev2: 0.35, grp: 0.2, map: 0.25 };
// one level per zoom gesture: a burst of wheel events (< 250ms apart) is one gesture and unfolds at most one thing;
// the next level waits for the next gesture
const gesture = { n: 0, last: 0, used: -1 };
function noteWheel() { const now = performance.now(); if (now - gesture.last > 250) gesture.n++; gesture.last = now; }
/** Unfold on the way in, fold on the way out; thresholds differ so the view never flickers between states. */
function adapt(cx, cy, zoomingIn, atFloor) {
  const th = thingAt(cx, cy);
  if (zoomingIn) {
    if (!th || gesture.used === gesture.n) return;
    const n = th.node;
    const unfold = (f) => { gesture.used = gesture.n; f(); };
    if (th.kind === 'group' && frac(th.rect) > 0.5) return unfold(() => spreadGroup(n.id, true));
    if (th.kind === 'tile' && frac(th.rect) > 0.5) return unfold(() => unfoldEvent(n.id, 1, true));
    if (th.kind === 'card' && n.ev.stages.length && !n.ev.external && n.level < 2 && frac(th.rect) > 0.55) return unfold(() => unfoldEvent(n.id, 2, true));
    if (th.kind === 'match' && th.m.node.maps?.length && !th.m.open && frac(th.rect) > 0.45) return unfold(() => toggleMaps(th.key, true));
    return;
  }
  if (!unfolded()) return;
  // the whole map in view: everything folds back into tiles
  if (atFloor) {
    const n = nodeAt(cx, cy);
    return relayoutAnchored(n?.ev?.id || n?.members?.[0]?.id, () => { foldEverything(); render(); });
  }
  for (const [key, a] of [...S.auto]) {
    const r = autoRect(a);
    if (!r) { S.auto.delete(key); continue; }
    const limit = a.type === 'ev' ? (S.fold.get(a.id) >= 2 && a.prev >= 1 ? REFOLD.ev2 : REFOLD.ev) : REFOLD[a.type];
    if (frac(r) < limit) {
      S.auto.delete(key);
      const anchor = a.type === 'grp' ? S.lay.nodes.find((n) => S.lay.groupOf.get(n.id) === a.id)?.id : a.id.split('|')[0];
      relayoutAnchored(anchor, () => { refold(a); render(); });
    }
  }
  // a card you unfolded yourself folds back once it is tiny
  const n = thingAt(cx, cy)?.node;
  if (n?.kind === 'card' && frac({ w: n.cw, h: n.cardH }) < 0.12) setLevel(n.id, 0);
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
  const v = VIEW(), W = v.x1 - v.x0 - 30, H = v.y1 - v.y0 - 20;
  const nk = Math.min(maxK, W / (x1 - x0 + 80), H / (y1 - y0 + 80));
  flyTo(nk, v.x0 + 15 + (W - (x1 - x0) * nk) / 2 - x0 * nk, v.y0 + 10 + (H - (y1 - y0) * nk) / 2 - y0 * nk);
}
stage.addEventListener('wheel', (e) => { e.preventDefault(); noteWheel(); cancelAnimationFrame(anim); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
// fingers on the map: one drags, two pinch (zoom about their midpoint, and pan with it); one pinch is one gesture
const fingers = new Map(); // pointerId -> [x, y]
let pinch = null; // { d, mid } at the last move
const pinchOf = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };
stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  cancelAnimationFrame(anim);
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  stage.setPointerCapture(e.pointerId);
  if (fingers.size === 2) { pinch = pinchOf(); gesture.n++; drag.moved = Infinity; return; } // not a tap any more
  if (fingers.size > 2) return;
  drag.on = true; drag.moved = 0; drag.last = [e.clientX, e.clientY]; stage.classList.add('drag');
});
stage.addEventListener('pointermove', (e) => {
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch && fingers.size >= 2) {
    const now = pinchOf();
    tx += now.mid[0] - pinch.mid[0]; ty += now.mid[1] - pinch.mid[1];
    zoomAt(now.d / pinch.d, now.mid[0], now.mid[1]);
    pinch = now;
    return;
  }
  if (!drag.on) return;
  const dx = e.clientX - drag.last[0], dy = e.clientY - drag.last[1]; drag.moved += Math.abs(dx) + Math.abs(dy); tx += dx; ty += dy; drag.last = [e.clientX, e.clientY]; applySoon();
});
// a finger lifted (or the browser took the touch over): carry on with the fingers still down
function liftFinger(e) {
  fingers.delete(e.pointerId);
  if (fingers.size < 2) pinch = null;
  if (fingers.size === 1) { drag.on = true; drag.last = [...fingers.values()][0]; return true; }
  return fingers.size > 1;
}
stage.addEventListener('pointercancel', (e) => { if (!liftFinger(e)) { drag.on = false; stage.classList.remove('drag'); } });
let lastClick = { id: null, t: 0 };
stage.addEventListener('pointerup', (e) => {
  if (liftFinger(e)) return;
  drag.on = false; stage.classList.remove('drag');
  // after a drag the pointer may rest on something else than when it started: hover that (or nothing)
  if (drag.moved >= 5) return hoverAt(document.elementFromPoint(e.clientX, e.clientY));
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  const tg = hit?.closest('[data-toggle]');
  if (tg) { const id = tg.getAttribute('data-toggle'); S.auto.delete('ev:' + id); return toggleExpand(id); }
  const fd = hit?.closest('[data-fold]');
  if (fd) return setLevel(fd.getAttribute('data-fold'), 0);
  const mp = hit?.closest('[data-maps]');
  if (mp) return toggleMaps(mp.getAttribute('data-maps'));
  const pick = hit?.closest('[data-pick]');
  if (pick && S.pickem) return togglePick(JSON.parse(pick.getAttribute('data-pick')));
  const tile = hit?.closest('.tile');
  if (tile) {
    const n = S.lay.nodes.find((x) => x.id === tile.getAttribute('data-id'));
    clearHL();
    if (n.kind === 'group') { spreadGroup(n.id); flyToEvents(n.members.map((m) => m.id), 1.1); return; }
    unfoldEvent(n.id, 1); openEvent(n.id); flyToEvents([n.id], 1.1); return;
  }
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
function goOverview() { closeAllTabs(); foldEverything(); render(); fitAll(); setHash(); }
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
  const ev = e.target.closest('[data-sev]'); if (ev) { const id = ev.getAttribute('data-sev'); unfoldEvent(id, 1); flyToEvents([id], 0.8); openEvent(id); return; }
  const f = e.target.closest('[data-sfollow]'); if (f) follow(f.getAttribute('data-sfollow'));
});

/* ---------- header controls ---------- */
$('zIn').onclick = () => zoomAt(1.3, innerWidth / 2, innerHeight / 2);
$('zOut').onclick = () => zoomAt(1 / 1.3, innerWidth / 2, innerHeight / 2);
$('zFit').onclick = () => { cancelAnimationFrame(anim); fitAll(); };
$('back').onclick = goOverview;
$('menuBtn').onclick = (e) => { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; };
addEventListener('click', (e) => { if (!e.target.closest('.menuwrap')) $('menu').hidden = true; });
$('menu').addEventListener('click', (e) => { if (e.target.closest('button')) $('menu').hidden = true; });
$('tNext').onclick = () => { $('panel').hidden = !$('panel').hidden; renderPanel(); };
$('tReplay').onclick = () => (S.replay ? stopReplay() : startReplay());
$('tPick').onclick = (e) => {
  S.pickem = !S.pickem; e.currentTarget.setAttribute('aria-pressed', S.pickem);
  const keep = { k, tx, ty }; render(); k = keep.k; tx = keep.tx; ty = keep.ty; apply(); updatePickBar();
};
/** Best team for what was typed: exact name, then a name starting with it, then a name containing it. */
function matchTeam(v) {
  const q = v.trim().toLowerCase(); if (!q) return null;
  const teams = allTeams(S.raw);
  return teams.find((x) => x.toLowerCase() === q) || teams.find((x) => x.toLowerCase().startsWith(q)) || teams.find((x) => x.toLowerCase().includes(q)) || null;
}
// the site's source repository (set data-repo on <html>); no link until it is set
const REPO = document.documentElement.dataset.repo || '';
if (REPO) { $('repoLink').href = REPO; $('repoLink').hidden = false; }

/* ---------- team picker: a filterable list grouped by region, keyboard-driven (↑ ↓ Enter Esc) ---------- */
const followInput = $('followInput'), teamMenu = $('teamMenu');
const REGIONS = ['Americas', 'EMEA', 'Pacific', 'China'];
let teamInfo = null, teamInfoOf = null; // per data: team -> { region, w, l, champ }
function teamsInfo() {
  if (teamInfoOf === S.data) return teamInfo;
  const champ = S.data.events.find((e) => e.kind === 'champions')?.winner;
  teamInfo = new Map(allTeams(S.raw).map((t) => {
    const votes = new Map();
    for (const ev of S.raw.events) if (ev.region && (ev.entrants.some((x) => x.team === t) || (ev.placements || []).some((x) => x.team === t))) votes.set(ev.region, (votes.get(ev.region) || 0) + 1);
    const region = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const s = teamSeason(S.data, t);
    const kinds = new Set(S.raw.events.filter((ev) => ev.entrants.some((x) => x.team === t) || (ev.placements || []).some((x) => x.team === t)).map((ev) => ev.kind));
    const level = kinds.has('masters') || kinds.has('champions') ? 'intl' : kinds.has('kickoff') || kinds.has('stage') || kinds.has('cup') ? 'league' : 'qual';
    return [t, { region: REGIONS.includes(region) ? region : null, level, w: s.w, l: s.l, champ: t === champ }];
  }));
  teamInfoOf = S.data;
  return teamInfo;
}
let menuItems = [], menuAt = -1;
// filters: region (null = all, 'other' = no region) and level ('all' | 'league' = league or international | 'intl')
const teamFilter = { region: null, level: 'all' };
const LEVELS = [['all', 'All teams'], ['league', 'League'], ['intl', 'International']];
const passLevel = (x, lv) => lv === 'all' || (lv === 'intl' ? x.level === 'intl' : x.level !== 'qual');
const passRegion = (x, r) => r == null || (r === 'other' ? x.region == null : x.region === r);
function filterBar(info, q) {
  const pool = rankTeams(q).map((t) => info.get(t));
  const chip = (kind, v, label, n, c) => `<button type="button" class="fchip" data-f="${kind}" data-v="${v ?? ''}" aria-pressed="${teamFilter[kind] === v}"${c ? ` style="--c:${c}"` : ''}>${esc(label)}<span>${n}</span></button>`;
  const lv = LEVELS.map(([v, label]) => chip('level', v, label, pool.filter((x) => passRegion(x, teamFilter.region) && passLevel(x, v)).length)).join('');
  const rg = [[null, 'All'], ...REGIONS.map((r) => [r, r]), ['other', 'Other']].map(([v, label]) => chip('region', v, label, pool.filter((x) => passLevel(x, teamFilter.level) && passRegion(x, v)).length, v && v !== 'other' ? color(v) : null)).join('');
  return `<div class="fbar"><div class="frow">${lv}</div><div class="frow">${rg}</div></div>`;
}
function rankTeams(q) {
  q = q.trim().toLowerCase();
  const all = allTeams(S.raw);
  if (!q) return all;
  const score = (t) => { const x = t.toLowerCase(); return x === q ? 0 : x.startsWith(q) ? 1 : x.split(/\s+/).some((w) => w.startsWith(q)) ? 2 : x.includes(q) ? 3 : 9; };
  return all.map((t) => [t, score(t)]).filter(([, sc]) => sc < 9).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}
function openTeamMenu() {
  if (!S.raw) return;
  const q = followInput.value === S.follow ? '' : followInput.value; // the box shows the followed team: list everyone
  const info = teamsInfo();
  const allRanked = rankTeams(q);
  const ranked = allRanked.filter((t) => { const x = info.get(t); return passLevel(x, teamFilter.level) && passRegion(x, teamFilter.region); });
  const hiddenByFilter = allRanked.length - ranked.length;
  // no query: grouped by region; a query: best matches first, region shown per row
  const groups = q.trim() ? [[null, ranked]] : [...REGIONS, null].map((r) => [r, ranked.filter((t) => info.get(t).region === r)]).filter(([, ts]) => ts.length);
  menuItems = groups.flatMap(([, ts]) => ts);
  menuAt = menuItems.length ? Math.max(0, menuItems.indexOf(S.follow)) : -1;
  if (q.trim()) menuAt = menuItems.length ? 0 : -1;
  const hi = (t) => { const k = q.trim() ? t.toLowerCase().indexOf(q.trim().toLowerCase()) : -1; return k < 0 ? esc(t) : `${esc(t.slice(0, k))}<mark>${esc(t.slice(k, k + q.trim().length))}</mark>${esc(t.slice(k + q.trim().length))}`; };
  let idx = 0;
  const filtered = teamFilter.level !== 'all' || teamFilter.region != null;
  const none = hiddenByFilter && filtered
    ? `<div class="tnone">${q.trim() ? `No team matches “${esc(q.trim())}” here.` : 'No teams here.'} <button type="button" class="fclear">Show ${hiddenByFilter} in all teams</button></div>`
    : `<div class="tnone">No team matches “${esc(q.trim())}”</div>`;
  teamMenu.innerHTML = filterBar(info, q) + (menuItems.length ? groups.map(([r, ts]) => `${q.trim() ? '' : `<div class="tgroup" style="--c:${color(r ?? 'other')}">${esc(r ?? 'Other')}<span>${ts.length}</span></div>`}${ts.map((t) => {
    const x = info.get(t), i = idx++;
    const rec = x.w + x.l ? `<span class="rec">${x.w}–${x.l}</span>` : '';
    return `<div class="topt${t === S.follow ? ' cur' : ''}" role="option" id="topt${i}" data-i="${i}" aria-selected="${i === menuAt}"><i class="dot" style="background:${teamColor(t)}"></i><span class="nm">${hi(t)}</span>${x.champ ? '<span class="star" title="Champion">★</span>' : ''}${q.trim() && x.region ? `<span class="rg" style="color:${color(x.region)}">${esc(x.region)}</span>` : ''}${rec}</div>`;
  }).join('')}`).join('') : none);
  teamMenu.hidden = false; followInput.setAttribute('aria-expanded', 'true');
  teamMenu.style.setProperty('--fbar-h', `${teamMenu.querySelector('.fbar').offsetHeight - 4}px`); // region headers stick under the filters
  markMenu(true);
}
function markMenu(scroll) {
  teamMenu.querySelectorAll('.topt').forEach((o) => o.setAttribute('aria-selected', String(+o.dataset.i === menuAt)));
  const cur = teamMenu.querySelector(`#topt${menuAt}`);
  if (cur) { followInput.setAttribute('aria-activedescendant', cur.id); if (scroll) cur.scrollIntoView({ block: 'nearest' }); } else followInput.removeAttribute('aria-activedescendant');
}
function closeTeamMenu() { teamMenu.hidden = true; followInput.setAttribute('aria-expanded', 'false'); followInput.removeAttribute('aria-activedescendant'); }
function pickTeam(t) { closeTeamMenu(); if (t) { follow(t); followInput.blur(); } }
followInput.addEventListener('focus', () => { followInput.select(); openTeamMenu(); });
followInput.addEventListener('input', () => { followInput.classList.remove('nomatch'); openTeamMenu(); });
followInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (teamMenu.hidden) return openTeamMenu();
    if (!menuItems.length) return;
    menuAt = (menuAt + (e.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length; markMenu(true);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const t = (!teamMenu.hidden && menuItems[menuAt]) || matchTeam(followInput.value);
    if (t) pickTeam(t); else followInput.classList.add('nomatch');
  } else if (e.key === 'Escape') {
    e.preventDefault(); closeTeamMenu(); followInput.value = S.follow || ''; followInput.blur();
  } else if (e.key === 'Tab') closeTeamMenu();
});
followInput.addEventListener('blur', () => setTimeout(() => { if (!teamMenu.contains(document.activeElement)) { closeTeamMenu(); if (!followInput.value.trim() || followInput.value !== S.follow) followInput.value = S.follow || ''; } }, 120));
teamMenu.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the box while clicking the list
teamMenu.addEventListener('mousemove', (e) => { const o = e.target.closest('.topt'); if (o && +o.dataset.i !== menuAt) { menuAt = +o.dataset.i; markMenu(false); } });
teamMenu.addEventListener('click', (e) => {
  const f = e.target.closest('.fchip');
  if (f) { const v = f.dataset.v || null; teamFilter[f.dataset.f] = f.dataset.f === 'level' ? v || 'all' : v; return openTeamMenu(); }
  if (e.target.closest('.fclear')) { teamFilter.region = null; teamFilter.level = 'all'; return openTeamMenu(); }
  const o = e.target.closest('.topt'); if (o) pickTeam(menuItems[+o.dataset.i]);
});
$('followClear').onclick = () => follow(null, { open: false });
$('about').onclick = () => showTab('about', 'About', `<h2>About this tree</h2>
  <p>Every event, slot and result comes from <a href="https://liquipedia.net/valorant/Main_Page" target="_blank" rel="noopener">Liquipedia</a>: participant lists say where each team qualified from, prize pools say which places qualify where, and brackets and standings are read from the rendered pages. It rebuilds itself on a schedule, so new pages, formats and results appear without code changes.</p>
  <p><b>Getting around.</b> Zoomed out you see the season as tiles. Each one unfolds on its own: zoom into it (or click it) for its teams and slots, again (or EXPAND) for its brackets and tables, and into a match for its maps. Zooming back out folds them again; FOLD or Esc folds by hand. Click any team to follow it, then step through its season with ◀ ▶ or the arrow keys.</p>
  <p>Events Riot has announced but Liquipedia has no page for yet have dashed outlines, and formats Riot hasn't published yet are drawn in their most likely shape and marked <b>LIKELY FORMAT</b>; the real bracket replaces them as soon as Liquipedia has it.</p>
  ${REPO ? `<p>The code is open source: <a href="${esc(REPO)}" target="_blank" rel="noopener">${esc(REPO.replace(/^https?:\/\//, ''))}</a>.</p>` : ''}
  <p class="muted">${esc(S.raw.attribution)}. Generated ${esc(new Date(S.raw.generated).toUTCString())}.</p>
  ${S.raw.sources.length ? `<p><b>Announcement sources</b></p><ul>${S.raw.sources.map(([t, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ul>` : ''}`);
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === '0') fitAll();
  if (e.key === '/') { e.preventDefault(); $('followInput').focus(); }
  if (e.key === ' ' && S.replay) { e.preventDefault(); playReplay(!S.replay.playing); }
  if (e.key === 'Escape') {
    if (!drawer.hidden) closeTab();
    else if (!$('panel').hidden) $('panel').hidden = true;
    else if (unfolded()) goOverview();
  }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && S.step) { e.preventDefault(); (e.key === 'ArrowLeft' ? $('stepPrev') : $('stepNext')).click(); }
});
let lastWidth = innerWidth;
addEventListener('resize', () => { if (innerWidth !== lastWidth) { lastWidth = innerWidth; fitAll(); } else apply(); });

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
  if (deep.kind === 'team' && deep.value) follow(deep.value);
  else if (deep.kind === 'event' && deep.value) { focusEvent(deep.value); openEvent(deep.value); }
});

/* ---------- boot ---------- */
// where data comes from: the live site ('api/': data plus pushed changes) or a plain static copy ('')
const LIVE = { base: '', ws: null, v: 0, season: null, retry: 1e3 };
async function fetchSeason(season) {
  const res = await fetch(`${LIVE.base}data/${season}.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`no data for ${season}`);
  return { data: await res.json(), v: Number(res.headers.get('x-version')) || 0 };
}
async function load(season, deep = null, preloaded = null) {
  const got = (await preloaded) || await fetchSeason(season);
  S.raw = got.data; S.data = S.raw;
  connectLive(S.raw.season, got.v);
  foldEverything(); S.follow = null; S.step = null; S.replay = null; clearInterval(replayTimer); $('replay').hidden = true;
  S.picks = JSON.parse(localStorage.getItem(`vct-picks-${season}`) || '{}');
  $('seasonTitle').textContent = S.raw.season;
  setSubtitle();
  closeTeamMenu();
  closeAllTabs();
  render(); fitAll(); updatePickBar(); renderPanel(); renderStrip();
  if (deep?.kind === 'team' && deep.value && allTeams(S.raw).includes(deep.value)) follow(deep.value);
  renderSteps();
  if (deep?.kind === 'event' && deep.value) { focusEvent(deep.value); openEvent(deep.value); }
  if (!S.follow) followInput.value = '';
  setHash();
}
function setSubtitle() {
  const evs = S.raw.events.filter((e) => !e.external);
  const done = evs.filter((e) => e.status === 'done').length;
  $('subtitle').textContent = `${plural(evs.length, 'event')} · ${done} finished · data from Liquipedia, updated ${new Date(S.raw.generated).toUTCString().slice(5, 22)} UTC`;
}

/* ---------- live: while the tab is visible, re-check this season's data file (our own host, never Liquipedia) ---------- */
// the file is rewritten only when the data changes, so a new `generated` means new data; unchanged files revalidate cheaply
const LIVE_EVERY = 60e3;
let liveBusy = false;
async function checkLive() {
  if (LIVE.base || document.hidden || liveBusy || !S.raw) return; // the live site pushes changes instead
  liveBusy = true;
  try {
    const season = S.raw.season;
    const { data: fresh } = await fetchSeason(season);
    if (S.raw?.season === season && fresh.generated !== S.raw.generated) swapData(fresh);
  } catch { /* offline or mid-deploy: try again next time */ } finally { liveBusy = false; }
}
/** New data for the same season, everything the reader has open kept: view, folds, followed team, tabs, replay. */
function swapData(fresh) {
  S.raw = fresh;
  S.data = S.replay ? asOf(S.raw, S.replay.t) : S.raw;
  if (S.step) {
    const cur = S.step.ids[S.step.i];
    S.step.ids = teamSeason(S.data, S.step.team).events.map((r) => r.id);
    S.step.i = S.step.ids.indexOf(cur);
    renderSteps();
  }
  const keep = { k, tx, ty };
  render(); k = keep.k; tx = keep.tx; ty = keep.ty; apply();
  setSubtitle(); updatePickBar(); renderPanel(); renderStrip(); refreshTab(); markSelected();
  if (!teamMenu.hidden) openTeamMenu();
}
setInterval(checkLive, LIVE_EVERY);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkLive(); if (LIVE.base && !LIVE.ws && S.raw) connectLive(S.raw.season, LIVE.v); } });

/* the live site pushes each change as a patch (site/patch.js) over a WebSocket; a gap or a 'reload' fetches it all again */
function connectLive(season, v) {
  LIVE.v = v; LIVE.season = season;
  if (LIVE.ws) { const old = LIVE.ws; LIVE.ws = null; old.close(); }
  if (!LIVE.base) return;
  const url = new URL(`${LIVE.base}live/${season}?v=${v}`, location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(url);
  LIVE.ws = ws;
  ws.onopen = () => { LIVE.retry = 1e3; };
  ws.onmessage = (e) => {
    if (LIVE.ws !== ws || S.raw?.season !== season || e.data === 'pong') return;
    const m = JSON.parse(e.data);
    if (m.type === 'patch' && m.v === LIVE.v + 1) { LIVE.v = m.v; swapData(applyPatch(S.raw, m.patch)); }
    else if (m.type === 'reload' || (m.type === 'patch' && m.v > LIVE.v + 1)) resync(season);
  };
  ws.onclose = () => {
    if (LIVE.ws !== ws) return;
    LIVE.ws = null;
    if (document.hidden) return; // reconnects when the tab is shown again
    setTimeout(() => { if (!LIVE.ws && LIVE.season === season) connectLive(season, LIVE.v); }, LIVE.retry);
    LIVE.retry = Math.min(30e3, LIVE.retry * 2);
  };
}
async function resync(season) {
  try { const { data, v } = await fetchSeason(season); if (S.raw?.season !== season) return; LIVE.v = v; swapData(data); }
  catch { /* the next change or reconnect tries again */ }
}

(async () => {
  try {
    const boot = window.__boot; // requests index.html already started
    const got = boot ? await boot.idx : { data: await (await fetch('data/index.json', { cache: 'no-cache' })).json(), base: '' };
    LIVE.base = got.base;
    const idx = got.data;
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
