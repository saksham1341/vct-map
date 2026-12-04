// Merge the season graph + parsed page HTML (+ projections) into the JSON the site renders.
import { project, PROJECTION_NOTES } from './projections.mjs';

const lpUrl = (t) => 'https://liquipedia.net/valorant/' + encodeURI(t.replace(/ /g, '_'));
const day = 864e5;

export function statusOf(ev, now) {
  const s = ev.sdate ? Date.parse(ev.sdate) : null;
  const e = ev.edate ? Date.parse(ev.edate) + day : null;
  if (ev.winner) return 'done';
  if (s && now < s) return 'upcoming';
  if (s && (!e || now <= e + 2 * day)) return 'live';
  if (e && now > e + 2 * day) return 'done';
  return 'upcoming';
}

/**
 * graph: output of buildGraph/discover; pages: Map(title -> readHtml result); now: ms.
 */
export function assemble(graph, pages, { now = Date.now(), sources = [] } = {}) {
  const byId = new Map(graph.events.map((e) => [e.id, e]));
  const read = (t) => pages.get(t) || { stages: [], placements: [], points: null };

  // per-event parsed data (main page first, then its stage pages)
  const parsed = new Map();
  for (const ev of graph.events) {
    const main = read(ev.page);
    const subs = ev.stagePages.map(read);
    const stages = [...main.stages, ...subs.flatMap((s) => s.stages)].filter(usefulStage);
    const placements = main.placements.length ? main.placements : subs.find((s) => s.placements.length)?.placements || [];
    parsed.set(ev.id, { stages, placements, points: main.points || subs.find((s) => s.points)?.points || null });
  }

  const teamAt = (id, place) => {
    const p = parsed.get(id);
    if (!p || place == null) return null;
    if (p.points && !p.placements.length) return null; // points seeds are not plain ranks
    return p.placements[place - 1]?.team || null;
  };
  const shortOf = (id) => byId.get(id)?.short || id.split('/').slice(-2).join(' ');

  const events = graph.events.map((ev) => {
    const p = parsed.get(ev.id);
    const winner = p.placements.find((x) => x.place === '1' && x.team)?.team || null;
    const entrants = ev.entrants.map((x) => {
      const from = x.source.kind === 'event' ? { event: x.source.event, place: x.source.place ?? null } : null;
      const team = x.team || (from ? teamAt(from.event, from.place) : null);
      const label = from ? `${shortOf(from.event)}${from.place ? ` #${from.place}` : ''}` : x.source.text || (x.source.kind === 'invite' ? 'Invited' : 'Open entrant');
      return { team, label, from, invite: x.source.kind === 'invite' };
    });
    const places = [];
    for (const s of ev.places) {
      if (!s.qualifies.length && s.from !== 1) continue;
      for (let place = s.from; place <= s.to; place++) {
        places.push({ place, team: p.placements[place - 1]?.team || null, qualifies: s.qualifies, planned: Boolean(s.planned) });
      }
    }
    if (!places.some((x) => x.place === 1) && ev.kind !== 'points' && !ev.external) places.unshift({ place: 1, team: winner, qualifies: [] });
    places.sort((a, b) => a.place - b.place);

    let stages = p.stages;
    let projectedNote = null;
    if (!stages.length && ev.projected) {
      const seeds = entrants.map((x) => ({ label: x.team || x.label, region: byId.get(x.from?.event)?.region || null, seed: x.from?.place ?? null }));
      stages = project(ev.projected, seeds);
      projectedNote = PROJECTION_NOTES[ev.projected] || null;
    }
    const out = {
      id: ev.id, name: ev.name, short: ev.short, region: ev.region, kind: ev.kind, tier: ev.tier,
      sdate: ev.sdate, edate: ev.edate, city: ev.city, country: ev.country, teamCount: ev.teamCount,
      url: ev.exists ? lpUrl(ev.page) : null, planned: Boolean(ev.planned), external: ev.external,
      winner, entrants, places, stages, awardsPoints: ev.awardsPoints,
      points: p.points ? p.points.slice(0, 12) : null,
      notes: ev.notes || [], projectedNote,
    };
    out.status = statusOf(out, now);
    return out;
  });

  return {
    season: Number(graph.season), generated: new Date(now).toISOString(),
    attribution: 'Data from Liquipedia (liquipedia.net/valorant), CC-BY-SA 3.0',
    sources, events, edges: graph.edges,
  };
}

function usefulStage(s) {
  if (s.type === 'bracket') return s.roots.length > 0;
  if (s.type === 'standings') return s.rows.length > 0 && s.rows.some((r) => r.team);
  return false;
}
