import { K, layoutSeason, blockLayout, ordinal } from './layout.js';

const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const el = (t, a = {}, p) => { const e = document.createElementNS(NS, t); for (const k in a) if (a[k] != null) e.setAttribute(k, a[k]); p && p.appendChild(e); return e; };
const txt = (p, x, y, s, a = {}) => { const t = el('text', { x, y, ...a }, p); t.textContent = s; return t; };
const fit = (s, w, px = 6.3) => { s = String(s ?? ''); const n = Math.floor(w / px); return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const color = (region) => `var(--${region ?? 'global'})`;
const fmtDate = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
const range = (ev) => (ev.sdate ? `${fmtDate(ev.sdate)} – ${fmtDate(ev.edate)}` : 'dates TBA');

let DATA = null, LAY = null;

/* ---------- stage blocks (shared by main canvas and modal) ---------- */
function drawBlock(g, stage, lay, x, y) {
  const proj = stage.projected;
  const b = el('g', { class: `blk node${proj ? ' proj' : ''}` }, g);
  if (stage.type === 'standings') {
    el('rect', { class: 'body', x, y, width: lay.w, height: lay.h, rx: 8 }, b);
    txt(b, x + 12, y + 17, fit(stage.title || 'Standings', lay.w - 80, 7), { 'font-size': 12, 'font-weight': 700 });
    if (proj) txt(b, x + lay.w - 8, y + 16, 'PROJECTED', { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end', fill: '#f3c97a' });
    stage.rows.forEach((r, i) => {
      const ry = y + 26 + i * K.ROW;
      const rg = el('g', { class: 'row node', 'data-team': r.team || null }, b);
      el('rect', { x: x + 2, y: ry, width: lay.w - 4, height: K.ROW }, rg);
      if (r.status === 'up') el('rect', { x: x + 2, y: ry + 3, width: 3, height: K.ROW - 6, fill: 'var(--win)' }, b);
      if (r.status === 'down') el('rect', { x: x + 2, y: ry + 3, width: 3, height: K.ROW - 6, fill: '#a0545a' }, b);
      txt(rg, x + 12, ry + 14, r.rank ?? '·', { 'font-size': 10, class: 'mono', fill: 'var(--muted)' });
      txt(rg, x + 32, ry + 14, fit(r.team || r.label, lay.w - 100), { 'font-size': 11.5, fill: r.team ? '#e9e6e1' : '#aab0bd' });
      if (r.record) txt(rg, x + lay.w - 8, ry + 14, r.record, { 'font-size': 10, class: 'mono', 'text-anchor': 'end', fill: 'var(--muted)' });
    });
    if (stage.note) txt(b, x + 12, y + 26 + stage.rows.length * K.ROW + 14, stage.note, { 'font-size': 10.5, fill: 'var(--muted)' });
    return b;
  }
  // bracket
  txt(b, x, y + 14, fit(stage.title || 'Bracket', 400, 7) + (proj ? '  · PROJECTED' : ''), { 'font-size': 12, 'font-weight': 700, fill: proj ? '#f3c97a' : '#e9e6e1' });
  for (const l of lay.links) {
    const a = { x: x + l.from.x + l.from.w, y: y + l.from.y + l.from.h / 2 }, c = { x: x + l.to.x, y: y + l.to.y + l.to.h / 2 };
    const mx = (a.x + c.x) / 2;
    el('path', { class: 'edge inner', d: `M${a.x},${a.y} H${mx} V${c.y} H${c.x}` }, b);
  }
  for (const m of lay.matches) {
    const mg = el('g', { class: `match node${m.node.projected ? ' proj' : ''}` }, b);
    const mx = x + m.x, my = y + m.y;
    el('rect', { class: 'body', x: mx, y: my, width: m.w, height: m.h, rx: 5 }, mg);
    el('line', { x1: mx, x2: mx + m.w, y1: my + K.MROW, y2: my + K.MROW, stroke: '#ffffff12' }, mg);
    const decided = m.node.opps?.some((o) => o.win);
    (m.node.opps || []).slice(0, 2).forEach((o, i) => {
      const og = el('g', { class: `opp node${decided ? (o.win ? ' win' : ' lose') : ''}`, 'data-team': o.team || null }, mg);
      el('rect', { x: mx, y: my + i * K.MROW, width: m.w, height: K.MROW, fill: 'transparent' }, og);
      const name = o.team || o.label || 'TBD';
      txt(og, mx + 8, my + i * K.MROW + 14, fit(name, m.w - 34, 6), { class: 't', 'font-size': 11, fill: o.team ? '#e9e6e1' : '#8b91a1' });
      if (o.score != null) txt(og, mx + m.w - 8, my + i * K.MROW + 14, o.score, { 'font-size': 11, class: 'mono', 'text-anchor': 'end', fill: o.win ? '#fff' : '#9097a6' });
    });
    if (m.node.bestOf) txt(mg, mx + m.w, my - 3, `Bo${m.node.bestOf}`, { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end', fill: 'var(--faint)' });
  }
  return b;
}

/* ---------- main canvas ---------- */
function render() {
  const bg = $('bg'), ge = $('edges'), gn = $('nodes');
  bg.replaceChildren(); ge.replaceChildren(); gn.replaceChildren();
  LAY = layoutSeason(DATA);
  const W = LAY.width;
  LAY.lanes.forEach((l, i) => {
    el('rect', { x: -260, y: l.y, width: W + 520, height: l.h, fill: l.region == null ? '#f0624d08' : i % 2 ? 'var(--lane-b)' : 'var(--lane-a)' }, bg);
    const cx = -200, cy = l.y + l.h / 2;
    txt(bg, cx, cy, (l.region ?? 'International').toUpperCase(), { 'font-size': 26, 'font-weight': 700, fill: color(l.region), 'letter-spacing': '.12em', 'text-anchor': 'middle', transform: `rotate(-90 ${cx} ${cy})` });
  });
  // month markers along the top: earliest start date in each column
  LAY.colX.forEach((x, c) => {
    const evs = LAY.nodes.filter((n) => n.col === c && n.ev.sdate && !n.ev.external).map((n) => n.ev.sdate).sort();
    el('line', { x1: x - 40, x2: x - 40, y1: -70, y2: LAY.height, stroke: '#ffffff0a' }, bg);
    if (evs.length) txt(bg, x, -30, new Date(evs[0] + 'T00:00:00Z').toLocaleDateString('en', { month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase(), { 'font-size': 18, class: 'mono', fill: 'var(--muted)', 'letter-spacing': '.08em' });
  });

  for (const l of LAY.links) {
    const { a, b } = l;
    const dx = Math.max(50, (b.x - a.x) * 0.5);
    const p = el('path', { d: `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`, class: `edge ${l.edge.kind}${l.edge.planned ? ' planned' : ''}` }, ge);
    p.__link = l;
    l.el = p;
  }

  for (const n of LAY.nodes) {
    const ev = n.ev;
    const g = el('g', { class: `card node${ev.planned ? ' planned' : ''}${ev.external ? ' external' : ''}`, 'data-id': ev.id }, gn);
    n.el = g;
    el('rect', { class: 'body', x: n.x, y: n.y, width: K.W, height: n.cardH, rx: 8 }, g);
    el('rect', { x: n.x, y: n.y, width: 4, height: n.cardH, rx: 2, fill: color(ev.region) }, g);
    const champ = ev.kind === 'champions';
    if (champ) el('rect', { x: n.x, y: n.y, width: K.W, height: n.cardH, rx: 8, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2 }, g);
    txt(g, n.x + 14, n.y + 21, fit(ev.short, K.W - 70, 7.4), { 'font-size': 13.5, 'font-weight': 700 });
    txt(g, n.x + 14, n.y + 38, fit([range(ev), ev.city].filter(Boolean).join(' · '), K.W - 24, 5.9), { 'font-size': 10.5, fill: 'var(--muted)' });
    const chip = ev.planned ? ['ANNOUNCED', '#f3c97a'] : ev.status === 'live' ? ['LIVE', '#ff8b7a'] : ev.status === 'done' ? ['DONE', 'var(--win)'] : ev.external ? [String(ev.sdate || '').slice(0, 4), 'var(--muted)'] : ['UPCOMING', 'var(--muted)'];
    txt(g, n.x + K.W - 8, n.y + 16, chip[0], { 'font-size': 8.5, class: 'mono', 'text-anchor': 'end', fill: chip[1] });
    if (n.divider != null) { const dy = n.rows[n.divider].y - K.DIV / 2; el('line', { x1: n.x + 10, x2: n.x + K.W - 10, y1: dy, y2: dy, stroke: '#ffffff22', 'stroke-dasharray': '3 3' }, g); }
    for (const r of n.rows) {
      const rg = el('g', { class: `row node ${r.type}${r.q ? ' q' : ''}`, 'data-team': r.team || null }, g);
      r.el = rg;
      el('rect', { x: r.x + 4, y: r.y, width: r.w - 4, height: r.h }, rg);
      const strong = r.type === 'place';
      const fill = r.team ? (strong ? '#fff' : '#d8dbe2') : '#8b91a1';
      txt(rg, r.x + 14, r.y + 14, fit(r.label, r.w - (r.tag ? 86 : 26), 6.1), { 'font-size': 11.3, 'font-weight': strong ? 600 : 400, fill, 'font-style': r.type === 'info' ? 'italic' : null });
      if (r.tag) txt(rg, r.x + r.w - 8, r.y + 14, fit(r.tag, 78, 5.6), { 'font-size': 8.8, class: 'mono', 'text-anchor': 'end', fill: r.tag === 'SLOT' || r.tag.startsWith('→') ? 'var(--accent)' : r.tag.endsWith('PTS') ? 'var(--pts)' : 'var(--muted)' });
    }
    if (ev.winner && champ) txt(g, n.x + 14, n.y + n.cardH + 22, `🏆 ${ev.winner}`, { 'font-size': 16, 'font-weight': 700, fill: '#ffd27a' });
    n.blocks.forEach((bk, i) => {
      drawBlock(gn, bk.stage, bk.lay, bk.x, bk.y);
      const from = i === 0 ? { x: n.x + K.W, y: n.y + K.HEAD / 2 } : { x: n.blocks[i - 1].x + n.blocks[i - 1].lay.w, y: n.blocks[i - 1].y + 20 };
      const to = { x: bk.x, y: bk.y + 20 };
      el('path', { class: `edge inner${bk.stage.projected ? ' proj planned' : ''}`, d: `M${from.x},${from.y} C${from.x + 25},${from.y} ${to.x - 25},${to.y} ${to.x},${to.y}` }, ge);
    });
  }
  WORLD = { x: -280, y: -70, w: LAY.width + 330, h: LAY.height + 90 };
}

/* ---------- highlighting ---------- */
const svg = $('svg');
function clearHL() { svg.classList.remove('dim'); svg.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl')); }
function hlTeam(team) {
  clearHL(); svg.classList.add('dim');
  svg.querySelectorAll('[data-team]').forEach((n) => { if (n.getAttribute('data-team') === team) { n.classList.add('hl'); n.closest('.card,.blk,.match')?.classList.add('hl'); } });
  for (const l of LAY.links) if (l.team === team || (l.srow?.team === team)) { l.el.classList.add('hl'); }
}
function hlEvent(id) {
  clearHL(); svg.classList.add('dim');
  const n = LAY.nodes.find((x) => x.ev.id === id); n.el.classList.add('hl');
  for (const l of LAY.links) if (l.edge.from === id || l.edge.to === id) {
    l.el.classList.add('hl');
    LAY.nodes.find((x) => x.ev.id === (l.edge.from === id ? l.edge.to : l.edge.from))?.el.classList.add('hl');
  }
  $('nodes').querySelectorAll('.blk,.match').forEach((b) => b.classList.add('hl'));
}
$('nodes').addEventListener('mouseover', (e) => {
  if (dragging) return;
  const t = e.target.closest('[data-team]');
  if (t) return hlTeam(t.getAttribute('data-team'));
  const c = e.target.closest('.card');
  if (c) hlEvent(c.getAttribute('data-id'));
});
$('nodes').addEventListener('mouseleave', clearHL);

/* ---------- drawer + modal ---------- */
const drawer = $('drawer');
function openEvent(id) {
  const ev = DATA.events.find((e) => e.id === id);
  const chips = [ev.region ?? 'International', ev.planned ? 'announced' : ev.status, ev.projectedNote ? 'projected format' : null, ev.tier].filter(Boolean)
    .map((c) => `<span class="chip ${/projected|announced/.test(c) ? 'proj' : c}">${esc(c)}</span>`).join('');
  const kv = [['When', range(ev)], ['Where', [ev.city, ev.country].filter(Boolean).join(', ')], ['Teams', ev.teamCount || ev.entrants.length || ''], ['Winner', ev.winner || '']]
    .filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  const quals = ev.places.filter((p) => p.qualifies.length).map((p) => `<li>${ordinal(p.place)}${p.team ? ` · ${esc(p.team)}` : ''} → ${esc(DATA.events.find((x) => x.id === p.qualifies[0])?.short || p.qualifies[0])}</li>`).join('');
  drawer.innerHTML = `<button class="x" id="dClose">✕</button><h2>${esc(ev.name)}</h2><div class="chips">${chips}</div><dl>${kv}</dl>
    ${ev.stages.length ? `<button class="btn" id="dStages">Show ${ev.stages.length > 1 ? 'all stages' : ev.stages[0].type === 'bracket' ? 'bracket' : 'standings'}</button>` : ''}
    ${ev.url ? `<a class="btn" href="${esc(ev.url)}" target="_blank" rel="noopener">Liquipedia ↗</a>` : ''}
    ${quals ? `<p><b>Qualification</b></p><ul>${quals}</ul>` : ''}
    ${ev.projectedNote ? `<p>${esc(ev.projectedNote)}</p>` : ''}${ev.notes.map((n) => `<p>${esc(n)}</p>`).join('')}
    ${ev.planned ? '<p>Liquipedia has no page for this event yet; it is shown from Riot\'s announcement and fills in automatically once the page exists.</p>' : ''}`;
  drawer.hidden = false;
  $('dClose').onclick = () => (drawer.hidden = true);
  if ($('dStages')) $('dStages').onclick = () => openStages(ev);
}
function openStages(ev) {
  const m = $('msvg'); m.replaceChildren();
  let x = 10, h = 0;
  const g = el('g', {}, m);
  for (const s of ev.stages) { const lay = blockLayout(s); drawBlock(g, s, lay, x, 10); x += lay.w + 40; h = Math.max(h, lay.h); }
  m.setAttribute('width', x); m.setAttribute('height', h + 20);
  $('mHead').innerHTML = `${esc(ev.name)}<span>${esc(range(ev))}${ev.url ? ` · <a href="${esc(ev.url)}" target="_blank" rel="noopener" style="color:#9ccaff">Liquipedia ↗</a>` : ''}</span>`;
  $('modal').hidden = false;
}
$('mClose').onclick = () => ($('modal').hidden = true);
$('modal').onclick = (e) => { if (e.target.id === 'modal') $('modal').hidden = true; };
$('msvg').addEventListener('mouseover', (e) => { const t = e.target.closest('[data-team]'); $('msvg').querySelectorAll('.hl').forEach((n) => n.classList.remove('hl')); if (t) $('msvg').querySelectorAll(`[data-team="${CSS.escape(t.getAttribute('data-team'))}"]`).forEach((n) => n.classList.add('hl')); });
$('about').onclick = () => {
  drawer.innerHTML = `<button class="x" id="dClose">✕</button><h2>About this tree</h2>
  <p>Every event, slot and result comes from <a href="https://liquipedia.net/valorant/Main_Page" target="_blank" rel="noopener">Liquipedia</a>: participant lists say where each team qualified from, prize pools say which places qualify where, and brackets/standings are read from the rendered pages. The site rebuilds itself from Liquipedia on a schedule, so new pages, formats and results appear without code changes.</p>
  <p>Events Riot has announced but Liquipedia has no page for yet are drawn with dashed outlines from a small season plan, and formats that are not published yet are marked <b>PROJECTED</b> (hide them with the Projected button).</p>
  <p>${esc(DATA.attribution)}. Generated ${esc(new Date(DATA.generated).toUTCString())}.</p>
  ${DATA.sources.length ? `<p><b>Announcement sources</b></p><ul>${DATA.sources.map(([t, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ul>` : ''}`;
  drawer.hidden = false; $('dClose').onclick = () => (drawer.hidden = true);
};

/* ---------- pan / zoom ---------- */
const vp = $('vp'), stage = $('stage');
let k = 1, tx = 0, ty = 0, dragging = false, moved = 0, last = null, WORLD = { x: 0, y: 0, w: 1, h: 1 };
const apply = () => vp.setAttribute('transform', `translate(${tx},${ty}) scale(${k})`);
function fitAll() { const W = innerWidth, H = innerHeight - 70; k = Math.min(W / WORLD.w, H / WORLD.h) * 0.98; tx = (W - WORLD.w * k) / 2 - WORLD.x * k; ty = 70 + (H - WORLD.h * k) / 2 - WORLD.y * k; apply(); }
function zoomAt(f, cx, cy) { const nk = Math.max(0.03, Math.min(3, k * f)); tx = cx - (cx - tx) * nk / k; ty = cy - (cy - ty) * nk / k; k = nk; apply(); }
stage.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
stage.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; dragging = true; moved = 0; last = [e.clientX, e.clientY]; stage.classList.add('drag'); stage.setPointerCapture(e.pointerId); });
stage.addEventListener('pointermove', (e) => { if (!dragging) return; const dx = e.clientX - last[0], dy = e.clientY - last[1]; moved += Math.abs(dx) + Math.abs(dy); tx += dx; ty += dy; last = [e.clientX, e.clientY]; apply(); });
stage.addEventListener('pointerup', (e) => {
  dragging = false; stage.classList.remove('drag');
  if (moved < 5) { const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card'); if (hit) openEvent(hit.getAttribute('data-id')); }
});
$('zIn').onclick = () => zoomAt(1.3, innerWidth / 2, innerHeight / 2);
$('zOut').onclick = () => zoomAt(1 / 1.3, innerWidth / 2, innerHeight / 2);
$('zFit').onclick = fitAll;
$('tProj').onclick = (e) => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', on); svg.classList.toggle('hidep', !on); };
addEventListener('keydown', (e) => { if (e.key === '0') fitAll(); if (e.key === 'Escape') { drawer.hidden = true; $('modal').hidden = true; } });
addEventListener('resize', fitAll);

/* ---------- boot ---------- */
async function load(season) {
  const res = await fetch(`data/${season}.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`no data for ${season}`);
  DATA = await res.json();
  $('seasonTitle').textContent = DATA.season;
  const done = DATA.events.filter((e) => e.status === 'done' && !e.external).length, total = DATA.events.filter((e) => !e.external).length;
  const champ = DATA.events.find((e) => e.kind === 'champions');
  $('subtitle').textContent = `${total} events · ${done} finished${champ?.winner ? ` · champion: ${champ.winner}` : ''} · updated ${new Date(DATA.generated).toUTCString().slice(5, 22)} UTC · data: Liquipedia`;
  drawer.hidden = true;
  render(); fitAll();
  history.replaceState(null, '', `#${DATA.season}`);
}
(async () => {
  try {
    const idx = await (await fetch('data/index.json', { cache: 'no-cache' })).json();
    const sel = $('season');
    sel.innerHTML = idx.seasons.slice().reverse().map((s) => `<option>${s}</option>`).join('');
    const want = Number(location.hash.slice(1)) || Math.max(...idx.seasons);
    sel.value = want; sel.onchange = () => load(sel.value);
    await load(want);
  } catch (err) {
    document.body.insertAdjacentHTML('beforeend', `<div class="empty">Could not load season data (${esc(err.message)}). Run <code>&nbsp;node scripts/update.mjs 2027&nbsp;</code> first.</div>`);
  }
})();
