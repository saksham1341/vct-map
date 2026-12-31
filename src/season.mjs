// Season discovery: which Liquipedia pages form the season tree, and how they connect.
// The tree is built from Liquipedia's own qualification links:
//   - participant cards say where each team came from (page + placement), and
//   - prize pools say which placements qualify to which page.
// A small per-season plan adds events that have no page yet (with projected formats).
import { normTitle } from './lp-client.mjs';
import { readPage } from './wikitext.mjs';

const REGIONS = ['Americas', 'EMEA', 'Pacific', 'China'];
const SKIP = /\/(Statistics|Additional Content|Media|Broadcasts?|Transfers?)$|Game Changers|Partnered Teams|\/Qualification$/;
const STAGE_SUFFIX = /\/(Results|Swiss Stage|Group Stage|Playoffs|Open Qualifier|Round [\d-]+|Main Event)$/;

export const regionOf = (title, name = '') => REGIONS.find((r) => new RegExp(`(^|[/: ])${r}([/: ]|$)`).test(title) || new RegExp(`\\b${r}\\b`).test(name)) || null;

export function kindOf(title, name = '') {
  const s = `${title} ${name}`;
  if (/Championship Points|Points$/.test(title)) return 'points';
  if (/Champions(?! Tour)( \d{4})?$|\/Champions$/.test(title) || /^VALORANT Champions \d{4}/.test(name)) return 'champions';
  if (/Masters/.test(s)) return 'masters';
  if (/Kickoff$/.test(title)) return 'kickoff';
  if (/\/Cup \d$/.test(title)) return 'cup';
  if (/\/Stage \d$/.test(title)) return 'stage';
  return 'qualifier';
}

/**
 * Discover the season graph from Liquipedia.
 * Returns { events: Map(title -> event), stagePagesOf: Map(title -> [stage page titles]) }
 */
export async function discover(client, season, plan = null, log = () => {}) {
  const prefix = `VCT/${season}`;
  const titles = (await client.listPrefix(prefix)).filter((t) => !SKIP.test(t));
  log(`${titles.length} pages under ${prefix}`);
  const raw = await client.wikitext(titles);

  // referenced pages outside the prefix (e.g. previous-year Ascension) become leaf nodes; fetch for redirects + infobox
  const read = new Map();
  for (const [t, p] of raw) if (!p.missing) read.set(p.title, { ...readPage(p.title, p.text), revid: p.revid });
  const canon = new Map([...raw].map(([k, p]) => [normTitle(k), p.title]));
  const refs = new Set();
  for (const r of read.values()) {
    r.participants.forEach((p) => p.source.page && refs.add(normTitle(p.source.page)));
    r.prizePool.slots.forEach((s) => s.qualifies.forEach((q) => refs.add(q)));
    r.prizePool.stagePages.forEach((q) => refs.add(q));
  }
  const missingRefs = [...refs].filter((t) => !canon.has(t));
  if (missingRefs.length) {
    const extra = await client.wikitext(missingRefs);
    for (const [k, p] of extra) {
      canon.set(normTitle(k), p.missing ? normTitle(k) : p.title);
      if (!p.missing && !read.has(p.title)) read.set(p.title, { ...readPage(p.title, p.text), revid: p.revid, external: !p.title.startsWith(prefix) });
    }
  }
  return buildGraph({ season, read, canon, plan });
}

/** Pure graph assembly (unit-tested on fixtures). */
export function buildGraph({ season, read, canon = new Map(), plan = null }) {
  const C = (t) => (t ? canon.get(normTitle(t)) || normTitle(t) : null);
  const prefix = `VCT/${season}`;

  // stage pages belong to their parent event
  const stageOf = new Map();
  for (const r of read.values()) r.prizePool.stagePages.forEach((s) => stageOf.set(C(s), r.title));
  for (const t of read.keys()) {
    if (STAGE_SUFFIX.test(t) && !stageOf.has(t)) {
      const parent = t.replace(STAGE_SUFFIX, '');
      if (read.has(parent)) stageOf.set(t, parent);
    }
  }

  const events = new Map();
  const ensure = (title, r = read.get(title)) => {
    if (events.has(title)) return events.get(title);
    const ib = r?.infobox || {};
    const ev = {
      id: title, page: title, exists: Boolean(r), external: Boolean(r?.external) || !title.startsWith(prefix),
      name: ib.name || title.split('/').slice(-2).join(' '), short: shortName(title, ib.name),
      region: regionOf(title, ib.name), kind: kindOf(title, ib.name), tier: ib.tier || null,
      sdate: ib.sdate || null, edate: ib.edate || null, city: ib.city || null, country: ib.country || null,
      teamCount: ib.teamCount || null, revid: r?.revid ?? null,
      entrants: [], places: (r?.prizePool.slots || []).map((s) => ({ from: s.from, to: s.to, qualifies: s.qualifies.map(C) })),
      awardsPoints: Boolean(r?.prizePool.points), stagePages: [],
    };
    events.set(title, ev);
    return ev;
  };

  // nodes: pages with an infobox (not stage pages) + anything referenced by a qualification link
  for (const r of read.values()) if (r.infobox && !stageOf.has(r.title) && !r.external) ensure(r.title);
  for (const [stage, parent] of stageOf) if (events.has(parent) || read.has(parent)) ensure(parent).stagePages.push(stage);

  const edges = [];
  const edgeKey = new Set();
  const addEdge = (from, place, to, kind = 'qual') => {
    const k = `${from}|${place}|${to}|${kind}`;
    if (kind === 'qual' && place != null && edgeKey.has(k)) return;
    edgeKey.add(k);
    edges.push({ from, place, to, kind });
  };

  for (const r of read.values()) {
    if (stageOf.has(r.title) || r.external) continue; // pages from other seasons are leaves
    const ev = r.infobox || r.participants.length ? ensure(r.title) : null;
    if (!ev) continue;
    for (const p of r.participants) {
      const src = p.source.kind === 'event' ? C(p.source.page) : null;
      if (src) { ensure(src); addEdge(src, p.source.place, ev.id); }
      ev.entrants.push({ team: p.team, players: p.players, source: src ? { kind: 'event', event: src, place: p.source.place, text: p.source.text }
        : { kind: p.source.kind, text: p.source.text || null } });
    }
    for (const s of ev.places) for (const q of s.qualifies) {
      ensure(q);
      for (let place = s.from; place <= s.to; place++) addEdge(ev.id, place, q);
    }
  }

  // target events that have no participant list yet: one placeholder entrant per incoming slot
  for (const ev of events.values()) {
    const incoming = edges.filter((e) => e.to === ev.id && e.kind === 'qual');
    for (const e of incoming) {
      if (ev.entrants.some((x) => x.source.event === e.from && x.source.place === e.place)) continue;
      const unplaced = e.place != null && ev.entrants.find((x) => x.source.event === e.from && x.source.place == null);
      if (unplaced) unplaced.source.place = e.place;
      else ev.entrants.push({ team: null, source: { kind: 'event', event: e.from, place: e.place } });
    }
  }

  if (plan) applyPlan({ events, edges, ensure, plan, C });

  // championship points: every points-awarding event feeds its region's points page (global events feed all)
  const pointsPages = [...events.values()].filter((e) => e.kind === 'points' && e.region);
  for (const ev of events.values()) {
    if (!ev.awardsPoints || ev.external) continue;
    for (const pp of pointsPages) if (!ev.region || ev.region === pp.region) addEdge(ev.id, null, pp.id, 'points');
  }

  return prune({ events, edges, season });
}

/** Keep only the season final and everything that feeds it. */
function prune({ events, edges, season }) {
  const finals = [...events.values()].filter((e) => e.kind === 'champions' && !e.external);
  const keep = new Set(finals.map((e) => e.id));
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of edges) {
      if (keep.has(e.to) && !keep.has(e.from) && !events.get(e.to).external) { keep.add(e.from); grew = true; }
    }
  }
  // stop at external pages: they are leaves (their own sources belong to another season)
  const evs = [...events.values()].filter((e) => keep.has(e.id));
  const ids = new Set(evs.map((e) => e.id));
  const kept = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && !events.get(e.to).external);
  for (const e of evs) if (e.external) e.entrants = [];
  // pages from outside the season with no region of their own sit in the region they feed
  const byId = new Map(evs.map((e) => [e.id, e]));
  for (const e of evs.filter((x) => x.external && !x.region)) {
    const regs = [...new Set(kept.filter((x) => x.from === e.id).map((x) => byId.get(x.to).region))];
    if (regs.length === 1 && regs[0]) e.region = regs[0];
  }
  return { season, events: evs, edges: kept };
}

/** Merge a season plan: events that have no Liquipedia page yet, their expected slots and projected formats. */
function applyPlan({ events, edges, ensure, plan, C }) {
  for (const p of plan.events || []) {
    const id = C(p.page);
    const ev = events.get(id) || ensure(id, null);
    ev.planned = !ev.exists;
    for (const k of ['name', 'short', 'region', 'kind', 'sdate', 'edate', 'city', 'country', 'teamCount']) if (p[k] != null && (ev[k] == null || !ev.exists)) ev[k] = p[k];
    if (p.projected) ev.projected = p.projected;
    if (p.notes) ev.notes = p.notes;
    if (p.awardsPoints != null && !ev.exists) ev.awardsPoints = p.awardsPoints;
    for (const q of p.qualifies || []) {
      // only add planned slots if Liquipedia doesn't already define this event's qualification to that target
      const target = C(q.to);
      if (edges.some((e) => e.from === id && e.to === target && e.kind === 'qual')) continue;
      for (let place = q.from; place <= q.to_place; place++) {
        edges.push({ from: id, place, to: target, kind: 'qual', planned: true });
        const t = events.get(target) || ensure(target, null);
        if (!t.entrants.some((x) => x.source.event === id && x.source.place === place)) t.entrants.push({ team: null, source: { kind: 'event', event: id, place } });
      }
      if (!ev.places.some((s) => s.qualifies.includes(target))) ev.places.push({ from: q.from, to: q.to_place, qualifies: [target], planned: true });
    }
    for (const f of p.flows || []) edges.push({ from: id, place: null, to: C(f), kind: 'flow', planned: true });
  }
}

function shortName(title, name) {
  const region = regionOf(title, name);
  if (kindOf(title, name) === 'points' && region && title.startsWith('VCT/')) return `${region} Points`;
  const n = (name || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/^(VCT|VALORANT) \d{4}:?\s*/, '')   // "VCT 2027: Americas Kickoff"
    .replace(/^VALORANT\s+/, '')                  // "VALORANT Masters Toronto 2025"
    .replace(/\s+\d{4}$/, '')                      // trailing year
    .trim();
  return n || title.split('/').slice(-2).join(' ');
}
