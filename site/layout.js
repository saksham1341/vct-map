// Pure layout for a season JSON (no DOM). Used by app.js and by the unit tests.
export const K = { W: 240, HEAD: 50, ROW: 20, DIV: 8, PAD: 8, COLGAP: 110, STACKGAP: 22, LANEPAD: 34, BLOCKGAP: 46,
  MW: 176, MROW: 20, MGAPY: 14, MCOLGAP: 34, MAX_ENTRANTS: 16 };

export const LANE_ORDER = ['Americas', 'EMEA', null, 'Pacific', 'China'];
const MAIN = new Set(['kickoff', 'stage', 'cup', 'masters', 'champions']);
export const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

/** Rows shown on an event card. */
export function cardRows(ev, ctx) {
  const rows = [];
  if (!ev.external) {
    const list = ev.entrants;
    let shown = list;
    if (list.length > K.MAX_ENTRANTS) shown = list.filter((x) => x.from).slice(0, K.MAX_ENTRANTS);
    shown.forEach((x) => rows.push({ type: 'entrant', team: x.team, label: x.team || x.label, tag: x.invite ? 'INVITE' : x.from ? null : 'OPEN', from: x.from, sub: x.team ? x.label : null }));
    if (shown.length < list.length) rows.push({ type: 'info', label: `+${list.length - shown.length} more entrants` });
  }
  const top = rows.length;
  if (ev.points) ev.points.slice(0, 8).forEach((p, i) => rows.push({ type: 'points', team: p.team, label: p.team, tag: p.points != null ? `${p.points} PTS` : p.mark === 'Q' ? 'QUALIFIED' : p.mark, rank: i + 1 }));
  // placements that lead somewhere (plus the winner)
  const outPlaces = new Map();
  const known = (id) => ctx.has(id);
  for (const p of ev.places) {
    const qualifies = p.qualifies.filter(known);
    if (!qualifies.length && (p.place !== 1 || ev.external)) continue; // only places that lead into this tree (plus the winner)
    outPlaces.set(p.place, { ...p, qualifies });
  }
  for (const e of ctx.out.get(ev.id) || []) if (e.kind === 'qual' && e.place != null && !outPlaces.has(e.place)) outPlaces.set(e.place, { place: e.place, team: null, qualifies: [e.to] });
  for (const p of [...outPlaces.values()].sort((a, b) => a.place - b.place)) {
    const team = p.team || ctx.teamFromTargets(ev.id, p.place);
    const dest = p.qualifies.length ? ctx.short(p.qualifies[0]) : p.place === 1 ? 'Winner' : '';
    rows.push({ type: 'place', place: p.place, team, label: team ? `${ordinal(p.place)} · ${team}` : `${ordinal(p.place)}${dest && p.qualifies.length ? ' → ' + dest : ''}`,
      tag: p.qualifies.length ? (team ? '→ ' + dest : 'SLOT') : null, q: p.qualifies.length > 0 });
  }
  return { rows, divider: top > 0 && rows.length > top ? top : null };
}

export function cardHeight(r) {
  return K.HEAD + r.rows.length * K.ROW + (r.divider != null ? K.DIV : 0) + K.PAD;
}

/** Bracket tree -> positioned matches. Leaves top to bottom in Liquipedia's order; parents centred on children. */
export function bracketLayout(stage) {
  let roots = stage.roots.flatMap((r) => (r.opps ? [r] : r.children));
  const depth = (n) => 1 + Math.max(0, ...n.children.filter((c) => c.opps).map(depth));
  const maxD = Math.max(1, ...roots.map(depth));
  const MH = K.MROW * 2, SLOT = MH + K.MGAPY, COLW = K.MW + K.MCOLGAP;
  const matches = [], links = [];
  let leaf = 0;
  const place = (n, d) => {
    const kids = n.children.filter((c) => c.opps);
    const ys = kids.map((c) => place(c, d + 1));
    const y = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : (leaf++) * SLOT;
    const m = { node: n, x: (maxD - d) * COLW, y, w: K.MW, h: MH };
    matches.push(m);
    kids.forEach((c, i) => links.push({ from: matches.find((x) => x.node === c), to: m }));
    return y;
  };
  roots.forEach((r) => { place(r, 1); leaf += 0.5; });
  const top = 26;
  matches.forEach((m) => (m.y += top));
  const h = top + Math.ceil(leaf) * SLOT;
  return { w: maxD * COLW - K.MCOLGAP, h, matches, links };
}

export function standingsLayout(stage) {
  return { w: 230, h: 26 + stage.rows.length * K.ROW + (stage.note ? K.ROW : 0) + 6 };
}
export const blockLayout = (s) => (s.type === 'bracket' ? bracketLayout(s) : standingsLayout(s));

/** Column for every event: after everything that feeds it, and after main events that ended before it starts. */
export function columns(events, edges) {
  const col = new Map(events.map((e) => [e.id, 0]));
  const t = (d) => (d ? Date.parse(d) : NaN);
  const mains = events.filter((e) => MAIN.has(e.kind) && !e.external && e.edate);
  for (let iter = 0; iter < 200; iter++) {
    let changed = false;
    const bump = (id, v) => { if (col.has(id) && col.get(id) < v) { col.set(id, v); changed = true; } };
    for (const e of edges) if (col.has(e.from)) bump(e.to, col.get(e.from) + 1);
    for (const b of events) {
      if (b.external || b.kind === 'points' || !b.sdate) continue;
      for (const a of mains) if (a !== b && t(a.edate) < t(b.sdate)) bump(b.id, col.get(a.id) + 1);
    }
    if (!changed) break;
  }
  const used = [...new Set(col.values())].sort((a, b) => a - b);
  return new Map([...col].map(([id, c]) => [id, used.indexOf(c)]));
}

export function layoutSeason(data) {
  const byId = new Map(data.events.map((e) => [e.id, e]));
  const out = new Map(), inn = new Map();
  for (const e of data.edges) { (out.get(e.from) || out.set(e.from, []).get(e.from)).push(e); (inn.get(e.to) || inn.set(e.to, []).get(e.to)).push(e); }
  const ctx = {
    out, has: (id) => byId.has(id), short: (id) => byId.get(id)?.short || id.split('/').pop(),
    teamFromTargets: (id, place) => {
      for (const e of out.get(id) || []) {
        const t = byId.get(e.to)?.entrants.find((x) => x.from?.event === id && x.from?.place === place && x.team);
        if (t) return t.team;
      }
      return null;
    },
  };
  const col = columns(data.events, data.edges);
  const laneKey = (e) => (e.external ? e.region ?? null : e.region ?? null);
  const lanesPresent = LANE_ORDER.filter((r) => data.events.some((e) => laneKey(e) === r));
  for (const e of data.events) if (!lanesPresent.includes(laneKey(e))) lanesPresent.push(laneKey(e));

  // measure nodes
  const nodes = data.events.map((ev) => {
    const cr = cardRows(ev, ctx);
    const ch = cardHeight(cr);
    const inline = ev.region == null && !ev.external && ev.stages.length > 0;
    const blocks = inline ? ev.stages.map((s) => ({ stage: s, lay: blockLayout(s) })) : [];
    let bx = K.W + K.BLOCKGAP;
    blocks.forEach((b) => { b.dx = bx; bx += b.lay.w + K.BLOCKGAP; });
    const w = blocks.length ? bx - K.BLOCKGAP : K.W;
    const h = Math.max(ch, ...blocks.map((b) => b.lay.h));
    return { ev, rows: cr.rows, divider: cr.divider, cardH: ch, blocks, w, h, col: col.get(ev.id), lane: laneKey(ev) };
  });

  // columns: widths; lanes: heights from the tallest stack
  const ncol = Math.max(0, ...nodes.map((n) => n.col)) + 1;
  const colW = Array(ncol).fill(K.W);
  nodes.forEach((n) => (colW[n.col] = Math.max(colW[n.col], n.w)));
  const colX = []; let x = 0;
  for (let c = 0; c < ncol; c++) { colX.push(x); x += colW[c] + K.COLGAP; }
  const stacks = new Map();
  for (const n of nodes) {
    const k = `${n.lane}|${n.col}`;
    (stacks.get(k) || stacks.set(k, []).get(k)).push(n);
  }
  for (const s of stacks.values()) s.sort((a, b) => (a.ev.sdate || '').localeCompare(b.ev.sdate || '') || a.ev.short.localeCompare(b.ev.short));
  const laneH = new Map(lanesPresent.map((l) => [l, 120]));
  for (const [k, s] of stacks) {
    const l = s[0].lane;
    laneH.set(l, Math.max(laneH.get(l), s.reduce((h, n) => h + n.h + K.STACKGAP, -K.STACKGAP) + 2 * K.LANEPAD));
  }
  const lanes = []; let y = 0;
  for (const l of lanesPresent) { lanes.push({ region: l, y, h: laneH.get(l) }); y += laneH.get(l); }
  for (const [, s] of stacks) {
    const lane = lanes.find((L) => L.region === s[0].lane);
    const total = s.reduce((h, n) => h + n.h + K.STACKGAP, -K.STACKGAP);
    let yy = lane.y + (lane.region == null ? (lane.h - total) / 2 : K.LANEPAD);
    for (const n of s) { n.x = colX[n.col]; n.y = yy; yy += n.h + K.STACKGAP; }
  }

  // rows get absolute positions
  for (const n of nodes) {
    let ry = n.y + K.HEAD;
    n.rows.forEach((r, i) => { if (i === n.divider) ry += K.DIV; r.x = n.x; r.y = ry; r.w = K.W; r.h = K.ROW; ry += K.ROW; });
    n.blocks.forEach((b) => { b.x = n.x + b.dx; b.y = n.y; });
  }

  // links between events, anchored on the exact rows where possible
  const nodeOf = new Map(nodes.map((n) => [n.ev.id, n]));
  const used = new Set();
  const links = [];
  for (const e of data.edges) {
    const A = nodeOf.get(e.from), B = nodeOf.get(e.to);
    if (!A || !B) continue;
    const srow = e.kind === 'qual' && e.place != null ? A.rows.find((r) => r.type === 'place' && r.place === e.place) : null;
    let drow = null;
    if (e.kind === 'qual') {
      drow = B.rows.find((r) => r.type === 'entrant' && !used.has(r) && r.from?.event === e.from && (r.from.place === e.place || e.place == null));
      if (drow) used.add(drow);
    }
    const sx = A.blocks.length ? A.x + A.w : A.x + K.W;
    const a = srow ? { x: sx, y: srow.y + K.ROW / 2 } : { x: sx, y: A.y + K.HEAD / 2 };
    const b = drow ? { x: B.x, y: drow.y + K.ROW / 2 } : { x: B.x, y: B.y + K.HEAD / 2 };
    links.push({ edge: e, a, b, srow, drow, team: drow?.team || srow?.team || null });
  }
  return { nodes, lanes, colX, colW, width: x - K.COLGAP, height: y, links };
}
