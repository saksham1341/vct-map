// Pure layout for a season JSON (no DOM). Used by app.js and by the unit tests.
// Everything sits on one date scale: an event starts at its start date and is as wide as its date range
// (with a minimum width so short events stay readable). Two modes:
//   detail   – event cards with entrant/placement rows; brackets inline for global or expanded events
//   overview – big readable tiles; overlapping open qualifiers collapse into one group tile
export const K = { W: 240, HEAD: 50, ROW: 20, DIV: 8, PAD: 8, COLGAP: 110, STACKGAP: 22, LANEPAD: 34, BLOCKGAP: 46,
  MW: 176, MROW: 20, MGAPY: 14, MCOLGAP: 34, MAX_ENTRANTS: 16,
  TW: 300, TH: 168, GTH: 230, TSTACKGAP: 26, TLANEPAD: 40, GROUP_MIN: 3,
  PPD: 16, TPPD: 16, GUTTER: 300, TGUTTER: 360, HGAP: 14 };

export const LANE_ORDER = ['Americas', 'EMEA', null, 'Pacific', 'China'];
const MAIN = new Set(['kickoff', 'stage', 'cup', 'masters', 'champions']);
export const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

/** Stable colour per team (hue from a string hash). */
export function teamColor(team) {
  let h = 2166136261;
  for (const c of String(team)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return `hsl(${((h >>> 0) % 360)}, 70%, 64%)`;
}

function ctxFor(data) {
  const byId = new Map(data.events.map((e) => [e.id, e]));
  const out = new Map(), inn = new Map();
  for (const e of data.edges) { (out.get(e.from) || out.set(e.from, []).get(e.from)).push(e); (inn.get(e.to) || inn.set(e.to, []).get(e.to)).push(e); }
  return {
    byId, out, inn, has: (id) => byId.has(id), short: (id) => byId.get(id)?.short || id.split('/').pop(),
    teamFromTargets: (id, place) => {
      for (const e of out.get(id) || []) {
        const t = byId.get(e.to)?.entrants.find((x) => x.from?.event === id && x.from?.place === place && x.team);
        if (t) return t.team;
      }
      return null;
    },
  };
}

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
  const outPlaces = new Map();
  for (const p of ev.places) {
    const qualifies = p.qualifies.filter(ctx.has);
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

/** Bracket tree -> positioned matches. Leaves top to bottom in Liquipedia's order; parents centred on children.
 *  Every match gets a stable path ("0", "0.1", ...) used for pick'em keys. */
export function bracketLayout(stage) {
  const roots = stage.roots.flatMap((r, i) => (r.opps ? [[r, String(i)]] : r.children.map((c, j) => [c, `${i}.${j}`])));
  const depth = (n) => 1 + Math.max(0, ...n.children.filter((c) => c.opps).map(depth));
  const maxD = Math.max(1, ...roots.map(([r]) => depth(r)));
  const MH = K.MROW * 2, SLOT = MH + K.MGAPY, COLW = K.MW + K.MCOLGAP;
  const matches = [], links = [];
  let leaf = 0;
  const put = (n, d, path) => {
    const kids = n.children.map((c, i) => [c, `${path}.${i}`]).filter(([c]) => c.opps);
    const placed = kids.map(([c, p]) => put(c, d + 1, p));
    const ys = placed.map((m) => m.y);
    const y = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : (leaf++) * SLOT;
    const m = { node: n, path, x: (maxD - d) * COLW, y, w: K.MW, h: MH, kids: placed };
    matches.push(m);
    placed.forEach((c) => links.push({ from: c, to: m }));
    return m;
  };
  roots.forEach(([r, p]) => { put(r, 1, p); leaf += 0.5; });
  const top = 26;
  matches.forEach((m) => (m.y += top));
  return { w: maxD * COLW - K.MCOLGAP, h: top + Math.ceil(leaf) * SLOT, matches, links };
}

export function standingsLayout(stage) {
  return { w: 230, h: 26 + stage.rows.length * K.ROW + (stage.note ? K.ROW : 0) + 6 };
}
export const blockLayout = (s) => (s.type === 'bracket' ? bracketLayout(s) : standingsLayout(s));

const DAY = 864e5;
const ms = (d) => (d ? Date.parse(d + 'T00:00:00Z') : NaN);

/** Events without dates of their own (points races) are decided when the last event feeding them ends. */
function datesOf(data) {
  const byId = new Map(data.events.map((e) => [e.id, e]));
  const out = new Map();
  for (const ev of data.events) {
    if (ev.external) { out.set(ev.id, null); continue; }
    if (ev.sdate && ev.edate && ev.kind !== 'points') { out.set(ev.id, { s: ms(ev.sdate), e: ms(ev.edate) + DAY, own: true }); continue; }
    const ends = data.edges.filter((x) => x.to === ev.id).map((x) => byId.get(x.from)).filter((f) => f?.edate && !f.external).map((f) => ms(f.edate) + DAY);
    const at = ends.length ? Math.max(...ends) : ev.sdate ? ms(ev.sdate) : NaN;
    out.set(ev.id, Number.isFinite(at) ? { s: at, e: at, own: false } : null);
  }
  return out;
}

/**
 * The season's date scale. Base: gutter + days since the first of the season's first month × ppd. `stretch` lists
 * date ranges that need more room ({s, e, width}); over each, days get just enough pixels for that width, and the
 * whole map stretches with it. xOf / tOf map between time and x; minPpd(a, b) is the tightest day width in a range.
 */
export function timeScale(data, ppd, gutter, stretch = []) {
  const ds = [...datesOf(data).values()].filter(Boolean);
  const first = Math.min(...ds.map((d) => d.s)), last = Math.max(...ds.map((d) => d.e));
  const f = new Date(first), l = new Date(last);
  const t0 = Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 1);
  const tEnd = Date.UTC(l.getUTCFullYear(), l.getUTCMonth() + 1, 1);
  // elementary segments between every stretch boundary; each takes the largest day width asked of it
  const cuts = [...new Set([t0, tEnd, ...stretch.flatMap((r) => [r.s, r.e]).filter((t) => t > t0 && t < tEnd)])].sort((a, b) => a - b);
  const segs = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1];
    const need = Math.max(ppd, ...stretch.filter((r) => r.s <= a && r.e >= b).map((r) => r.width / ((r.e - r.s) / DAY)));
    segs.push({ a, b, ppd: need });
  }
  let x = gutter;
  for (const g of segs) { g.x = x; x += ((g.b - g.a) / DAY) * g.ppd; }
  const end = x;
  const segAt = (t) => segs.find((g) => t < g.b) || segs[segs.length - 1];
  const xOf = (t) => {
    if (t <= t0) return gutter + ((t - t0) / DAY) * segs[0].ppd;
    if (t >= tEnd) return end + ((t - tEnd) / DAY) * segs[segs.length - 1].ppd;
    const g = segAt(t); return g.x + ((t - g.a) / DAY) * g.ppd;
  };
  const tOf = (px) => {
    if (px <= gutter) return t0 + ((px - gutter) / segs[0].ppd) * DAY;
    const g = segs.find((s2) => px < s2.x + ((s2.b - s2.a) / DAY) * s2.ppd) || segs[segs.length - 1];
    return g.a + ((px - g.x) / g.ppd) * DAY;
  };
  const minPpd = (a, b) => Math.min(...segs.filter((g) => g.b > a && g.a < b).map((g) => g.ppd), Infinity);
  const months = [];
  for (let d = new Date(t0); d.getTime() <= last; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    months.push({ t: d.getTime(), x: xOf(d.getTime()), month: d.getUTCMonth(), year: d.getUTCFullYear() });
  }
  return { t0, t1: last, ppd, gutter, xOf, tOf, minPpd, months, end, segs };
}

function lanesOf(events) {
  const present = LANE_ORDER.filter((r) => events.some((e) => (e.region ?? null) === r));
  for (const e of events) if (!present.includes(e.region ?? null)) present.push(e.region ?? null);
  return present;
}

/**
 * x is fixed by the date scale; y packs each lane: every box takes the lowest free spot that does not overlap a box
 * already placed in its lane. Returns lanes with y/h.
 */
function pack(nodes, laneKeys, stackGap, lanePad, hgap) {
  const byLane = new Map(laneKeys.map((l) => [l, []]));
  for (const n of nodes) byLane.get(n.lane).push(n);
  const lanes = []; let y = 0;
  for (const l of laneKeys) {
    const placed = [];
    const list = byLane.get(l).sort((a, b) => a.x - b.x || b.h - a.h || a.name.localeCompare(b.name));
    for (const n of list) {
      const over = placed.filter((p) => p.x < n.x + n.w + hgap && n.x < p.x + p.w + hgap);
      const cands = [0, ...over.map((p) => p.ry + p.h + stackGap)].sort((a, b) => a - b);
      n.ry = cands.find((c) => over.every((p) => c + n.h <= p.ry || p.ry + p.h + stackGap <= c));
      placed.push(n);
    }
    const inner = Math.max(0, ...placed.map((p) => p.ry + p.h));
    const h = Math.max(120, inner + 2 * lanePad);
    const off = l == null ? (h - inner) / 2 : lanePad;
    for (const n of placed) n.y = y + off + n.ry;
    lanes.push({ region: l, y, h });
    y += h;
  }
  return { lanes, height: y };
}

/** Box geometry from dates: x at the start, width = duration (at least minW). Prior-season events go in the gutter. */
function place(n, d, sc, minW) {
  if (!d) { n.x = 0; n.w = sc.gutter - 60; n.span = null; return; }
  n.x = sc.xOf(d.s);
  n.span = d.own ? { x0: n.x, x1: sc.xOf(d.e) } : null;
  n.w = Math.max(minW, n.span ? n.span.x1 - n.x : 0);
}

/** A link into a global event or the final is part of the season's main path. */
const isMajor = (ctx, e) => e.kind === 'qual' && ['masters', 'champions'].includes(ctx.byId.get(e.to)?.kind);

export function layoutSeason(data, { mode = 'detail', expanded = new Set() } = {}) {
  return mode === 'overview' ? layoutOverview(data) : layoutDetail(data, expanded);
}

function layoutDetail(data, expanded) {
  const ctx = ctxFor(data);
  const dates = datesOf(data);
  const nodes = data.events.map((ev) => {
    const cr = cardRows(ev, ctx);
    const ch = cardHeight(cr);
    const n = { kind: 'card', id: ev.id, ev, name: ev.short, rows: cr.rows, divider: cr.divider, cardH: ch, lane: ev.region ?? null };
    const inline = ev.stages.length > 0 && expanded.has(ev.id);
    n.blocks = inline ? ev.stages.map((s, i) => ({ stage: s, index: i, lay: blockLayout(s) })) : [];
    n.open = n.blocks.length > 0;
    // an unfolded card holds three bands: entrants | its stages in order | final places
    n.blocksW = n.open ? n.blocks.reduce((w, b) => w + b.lay.w + K.BLOCKGAP, K.BLOCKGAP) + K.W : 0;
    const left = cr.rows.filter((r) => r.type === 'entrant' || r.type === 'info').length;
    const right = cr.rows.length - left;
    n.h = n.open ? K.HEAD + Math.max(left * K.ROW, right * K.ROW, ...n.blocks.map((b) => b.lay.h)) + K.PAD : ch;
    if (n.open) { n.divider = null; n.cardH = n.h; }
    return n;
  });
  // unfolded events stretch the timeline over their own dates so card + brackets fit inside them
  const stretch = nodes.filter((n) => n.blocks.length && dates.get(n.id)?.own).map((n) => ({ ...dates.get(n.id), width: K.W + n.blocksW + K.HGAP }));
  const sc = timeScale(data, K.PPD, K.GUTTER, stretch);
  for (const n of nodes) {
    const d = dates.get(n.id);
    place(n, d, sc, K.W + n.blocksW);
    // only the unfolded card takes its stretched width; others keep their normal size (their date bar shows the span)
    if (!n.open && d?.own) n.w = Math.max(K.W, ((d.e - d.s) / DAY) * K.PPD);
    n.cw = n.open ? n.w : Math.max(K.W, n.w);
    // stages spread evenly across the middle band
    const inner = n.w - 2 * K.W, used = n.blocks.reduce((w, b) => w + b.lay.w, 0);
    const gap = n.open ? (inner - used) / (n.blocks.length + 1) : 0;
    let bx = K.W + gap;
    n.blocks.forEach((b) => { b.dx = bx; bx += b.lay.w + gap; });
  }
  const geo = pack(nodes, lanesOf(data.events), K.STACKGAP, K.LANEPAD, K.HGAP);
  for (const n of nodes) {
    if (n.open) {
      let ly = n.y + K.HEAD, ry2 = n.y + K.HEAD;
      for (const r of n.rows) {
        const leftSide = r.type === 'entrant' || r.type === 'info';
        Object.assign(r, { x: leftSide ? n.x : n.x + n.w - K.W, y: leftSide ? ly : ry2, w: K.W, h: K.ROW });
        if (leftSide) ly += K.ROW; else ry2 += K.ROW;
      }
      n.blocks.forEach((b) => { b.x = n.x + b.dx; b.y = n.y + K.HEAD - 26; });
    } else {
      let ry = n.y + K.HEAD;
      n.rows.forEach((r, i) => { if (i === n.divider) ry += K.DIV; r.x = n.x; r.y = ry; r.w = n.cw; r.h = K.ROW; ry += K.ROW; });
      n.blocks.forEach((b) => { b.x = n.x + b.dx; b.y = n.y; });
    }
  }
  const nodeOf = new Map(nodes.map((n) => [n.id, n]));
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
    const sx = A.x + A.w;
    const a = srow ? { x: sx, y: srow.y + K.ROW / 2 } : { x: sx, y: A.y + K.HEAD / 2 };
    const b = drow ? { x: B.x, y: drow.y + K.ROW / 2 } : { x: B.x, y: B.y + K.HEAD / 2 };
    links.push({ edge: e, from: A.id, to: B.id, a, b, srow, drow, team: drow?.team || srow?.team || null, major: isMajor(ctx, e) });
  }
  for (const n of nodes) if (n.open) links.push(...innerLinks(n));
  return { mode: 'detail', nodes, links, ...geo, scale: sc, width: Math.max(sc.end, ...nodes.map((n) => n.x + n.w)) };
}

/** Where each team (or slot label) shows up in a stage block: first and last position, in world coordinates. */
function sitesOf(b) {
  const sites = new Map();
  const add = (name, x0, x1, y) => {
    if (!name) return;
    const s2 = sites.get(name);
    if (!s2) sites.set(name, { inX: x0, inY: y, outX: x1, outY: y });
    else { if (x0 < s2.inX) Object.assign(s2, { inX: x0, inY: y }); if (x1 > s2.outX) Object.assign(s2, { outX: x1, outY: y }); }
  };
  if (b.stage.type === 'standings') {
    b.stage.rows.forEach((r, i) => add(r.team || r.label, b.x, b.x + b.lay.w, b.y + 26 + i * K.ROW + K.ROW / 2));
  } else {
    for (const m of b.lay.matches) (m.node.opps || []).forEach((o, i) => add(o.team || o.label, b.x + m.x, b.x + m.x + m.w, b.y + m.y + i * K.MROW + K.MROW / 2));
  }
  return sites;
}

/** A team's path through an unfolded event: entrant row -> each stage it plays -> its final-place row. */
function innerLinks(n) {
  const stages = n.blocks.map(sitesOf);
  const out = [];
  const nameOf = (r) => r.team || r.label;
  const placeRows = n.rows.filter((r) => r.type === 'place' || r.type === 'points');
  for (const r of n.rows.filter((x) => x.type === 'entrant')) {
    const name = nameOf(r);
    let prev = { x: r.x + r.w, y: r.y + K.ROW / 2 };
    for (const st of stages) {
      const s2 = st.get(name);
      if (!s2) continue;
      out.push({ edge: { kind: 'inner' }, from: n.id, to: n.id, a: prev, b: { x: s2.inX, y: s2.inY }, team: r.team || null, inner: true });
      prev = { x: s2.outX, y: s2.outY };
    }
    const pr = r.team ? placeRows.find((p) => p.team === r.team) : null;
    if (pr && prev.x < pr.x) out.push({ edge: { kind: 'inner' }, from: n.id, to: n.id, a: prev, b: { x: pr.x, y: pr.y + K.ROW / 2 }, team: r.team, inner: true });
  }
  return out;
}

/** Qualifiers in one lane whose dates overlap (or nearly touch) form one cluster. */
function clusters(evs, dates) {
  const sorted = evs.slice().sort((a, b) => (dates.get(a.id)?.s ?? 0) - (dates.get(b.id)?.s ?? 0));
  const out = [];
  let cur = [], end = -Infinity;
  for (const ev of sorted) {
    const d = dates.get(ev.id);
    if (cur.length && d && d.s > end + 2 * DAY) { out.push(cur); cur = []; end = -Infinity; }
    cur.push(ev); if (d) end = Math.max(end, d.e);
  }
  if (cur.length) out.push(cur);
  return out;
}

function layoutOverview(data) {
  const ctx = ctxFor(data);
  const dates = datesOf(data);
  const sc = timeScale(data, K.TPPD, K.TGUTTER);
  // overlapping open qualifiers (and prior-season events) in one lane collapse into one group tile spanning their dates
  const minor = (ev) => (ev.external ? 'external' : ev.kind === 'qualifier' ? 'qualifier' : null);
  const buckets = new Map();
  for (const ev of data.events) {
    const k = minor(ev) ? `${ev.region ?? null}|${minor(ev)}` : ev.id;
    (buckets.get(k) || buckets.set(k, []).get(k)).push(ev);
  }
  const tileOf = new Map();
  const nodes = [];
  for (const [key, evs] of buckets) {
    const groups = minor(evs[0]) === 'external' ? [evs] : minor(evs[0]) ? clusters(evs, dates) : [evs];
    groups.forEach((g, gi) => {
      const parts = g.length >= K.GROUP_MIN ? [g] : g.map((e) => [e]);
      for (const p of parts) {
        const ev = p[0];
        const global = ev.region == null && !ev.external;
        const n = p.length > 1
          ? { kind: 'group', id: `group:${key}|${gi}`, members: p, name: ev.external ? `${p.length} feeder events` : `${p.length} open qualifiers` }
          : { kind: 'tile', id: ev.id, ev, name: ev.short };
        const ds = p.map((x) => dates.get(x.id)).filter(Boolean);
        const d = ds.length ? { s: Math.min(...ds.map((x) => x.s)), e: Math.max(...ds.map((x) => x.e)), own: ds.every((x) => x.own) } : null;
        place(n, d, sc, K.TW);
        Object.assign(n, { global, h: global ? K.GTH : K.TH, lane: ev.region ?? null });
        nodes.push(n);
        p.forEach((x) => tileOf.set(x.id, n));
      }
    });
  }
  const geo = pack(nodes, lanesOf(data.events), K.TSTACKGAP, K.TLANEPAD, K.HGAP);
  const agg = new Map();
  for (const e of data.edges) {
    const A = tileOf.get(e.from), B = tileOf.get(e.to);
    if (!A || !B || A === B) continue;
    const k = `${A.id}|${B.id}|${e.kind}`;
    if (!agg.has(k)) agg.set(k, { edge: { kind: e.kind, planned: Boolean(e.planned) }, from: A.id, to: B.id, A, B, count: 0, teams: new Set(), major: isMajor(ctx, e) });
    const l = agg.get(k);
    l.count++;
    l.edge.planned = l.edge.planned && Boolean(e.planned);
    const t = e.kind === 'qual' && e.place != null ? ctx.byId.get(e.to)?.entrants.find((x) => x.from?.event === e.from && x.from?.place === e.place)?.team : null;
    if (t) l.teams.add(t);
  }
  const links = [...agg.values()].map((l) => ({ ...l, a: { x: l.A.x + l.A.w, y: l.A.y + l.A.h / 2 }, b: { x: l.B.x, y: l.B.y + l.B.h / 2 } }));
  return { mode: 'overview', nodes, links, tileOf, ...geo, scale: sc, width: Math.max(sc.end, ...nodes.map((n) => n.x + n.w)) };
}
