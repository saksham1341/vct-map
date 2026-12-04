// Pure season logic used by the UI (and unit tests): time travel, team summaries, upcoming matches, pick'em.
const DAY = 864e5;
const ms = (d) => (d ? Date.parse(d) : NaN);
const endMs = (ev) => ms(ev.edate) + DAY;

/** Every bracket match with its event, stage index and stable path. */
export function allMatches(data) {
  const out = [];
  for (const ev of data.events) ev.stages.forEach((s, si) => {
    if (s.type !== 'bracket') return;
    const walk = (n, path) => { if (n.opps) out.push({ ev, si, path, m: n }); n.children.forEach((c, i) => walk(c, `${path}.${i}`)); };
    s.roots.forEach((r, i) => (r.opps ? walk(r, String(i)) : r.children.forEach((c, j) => walk(c, `${i}.${j}`))));
  });
  return out;
}

export const matchKey = (evId, si, path) => `${evId}|${si}|${path}`;

/** Season extent for the replay slider. */
export function seasonSpan(data) {
  const evs = data.events.filter((e) => !e.external && e.sdate);
  const s = Math.min(...evs.map((e) => ms(e.sdate))), e = Math.max(...evs.map((e) => endMs(e)));
  return { start: s, end: e };
}

/**
 * The season as it stood at time `t`: results after t are hidden, teams only appear in slots once they had qualified.
 */
export function asOf(data, t) {
  const byId = new Map(data.events.map((e) => [e.id, e]));
  const finished = (id) => { const e = byId.get(id); return !e || e.external || (e.edate && endMs(e) <= t) || (!e.edate && false); };
  const pointsDone = (ev) => data.edges.filter((x) => x.to === ev.id && x.kind === 'points').every((x) => finished(x.from));
  const hideMatch = (ev, m) => (m.time ? m.time > t : !(ev.edate && endMs(ev) <= t));
  const events = data.events.map((ev) => {
    if (ev.external) return ev;
    const started = ev.sdate && ms(ev.sdate) <= t;
    const done = ev.kind === 'points' ? pointsDone(ev) && started : ev.edate && endMs(ev) <= t;
    const stages = ev.stages.map((s) => {
      if (s.type === 'standings') {
        if (done) return s;
        return { ...s, rows: s.rows.map((r) => ({ ...r, record: started ? r.record && '–' : null, status: null })) };
      }
      const clip = (n) => {
        const kids = n.children.map(clip);
        if (!n.opps) return { ...n, children: kids };
        const hidden = hideMatch(ev, n);
        // a team is only shown in a later match once the match feeding it has been played
        const feedersOpen = kids.some((k) => k.opps && !k.opps.some((o) => o.win));
        const opps = n.opps.map((o) => ({ ...o, team: hidden && feedersOpen && n.children.length ? null : o.team, score: hidden ? null : o.score, win: hidden ? false : o.win }));
        return { ...n, opps, finished: !hidden && n.finished, maps: hidden ? undefined : n.maps, children: kids };
      };
      return { ...s, roots: s.roots.map(clip) };
    });
    const entrants = ev.entrants.map((x) => (x.team && x.from && !finished(x.from.event) ? { ...x, team: null } : x));
    return {
      ...ev, stages, entrants,
      winner: done ? ev.winner : null,
      places: ev.places.map((p) => (done ? p : { ...p, team: null })),
      placements: done ? ev.placements : [],
      points: ev.points && (done ? ev.points : null),
      status: done ? 'done' : started ? 'live' : 'upcoming',
    };
  });
  return { ...data, events, asOf: t };
}

/** Everything one team did in the season, in date order. */
export function teamSeason(data, team) {
  const rows = [];
  let w = 0, l = 0;
  for (const ev of data.events) {
    if (ev.external) continue;
    const entered = ev.entrants.some((x) => x.team === team) || (ev.placements || []).some((p) => p.team === team);
    let ew = 0, el = 0;
    for (const s of countedStages(ev)) {
      if (s.type === 'bracket') {
        const walk = (n) => { n.children.forEach(walk); if (!n.opps) return; const me = n.opps.find((o) => o.team === team); if (me && n.opps.some((o) => o.win)) me.win ? ew++ : el++; };
        s.roots.forEach(walk);
      } else {
        const r = s.rows.find((x) => x.team === team);
        const m = r?.record?.match(/^(\d+)\s*-\s*(\d+)$/);
        if (m) { ew += Number(m[1]); el += Number(m[2]); }
      }
    }
    const pts = ev.points?.find((p) => p.team === team);
    if (!entered && !ew && !el && !pts) continue;
    const placement = (ev.placements || []).find((p) => p.team === team)?.place || null;
    const qualified = ev.places.filter((p) => p.team === team && p.qualifies.length).map((p) => p.qualifies[0]);
    rows.push({ id: ev.id, short: ev.short, kind: ev.kind, sdate: ev.sdate || feedersEnd(data, ev.id), placement, w: ew, l: el, qualified, points: pts ? (pts.points ?? pts.mark) : null, status: ev.status });
    if (ev.kind !== 'points') { w += ew; l += el; }
  }
  rows.sort((a, b) => (a.sdate || 'z').localeCompare(b.sdate || 'z'));
  const final = data.events.find((e) => e.kind === 'champions');
  const champion = final?.winner === team;
  const last = [...rows].reverse().find((r) => r.kind !== 'points');
  return { team, events: rows, w, l, champion, road: last ? roadTo(data, team, last.id) : [] };
}

export function allTeams(data) {
  const s = new Set();
  for (const ev of data.events) {
    ev.entrants.forEach((x) => x.team && s.add(x.team));
    (ev.placements || []).forEach((p) => p.team && s.add(p.team));
  }
  return [...s].sort((a, b) => a.localeCompare(b));
}

/** Matches not played yet with a known time, soonest first. */
export function upcomingMatches(data, now) {
  return allMatches(data).filter(({ m }) => m.time && m.time > now - 3 * 36e5 && !m.opps.some((o) => o.win))
    .sort((a, b) => a.m.time - b.m.time);
}

/** Pick'em: a pick names the winner of an undecided match. Scored once the real result exists. */
export function scorePicks(data, picks) {
  let made = 0, right = 0, wrong = 0;
  for (const { ev, si, path, m } of allMatches(data)) {
    const p = picks[matchKey(ev.id, si, path)];
    if (!p) continue;
    made++;
    const w = m.opps.find((o) => o.win);
    if (w) (w.team === p || w.label === p ? right++ : wrong++);
  }
  return { made, right, wrong };
}

/** Name shown in an opponent slot, filling empty slots with the picked winners of the matches that feed it. */
export function slotNames(m, path, pickOf) {
  const names = m.opps.map((o) => o.team || o.label || null);
  const kidPicks = m.children.map((c, i) => (c.opps ? pickedWinner(c, `${path}.${i}`, pickOf) : null)).filter(Boolean);
  const picked = names.map(() => false);
  for (const k of kidPicks) {
    const i = names.findIndex((n, j) => !m.opps[j].team && (!n || /^Winner/.test(n)) && !picked[j]);
    if (i >= 0) { names[i] = k; picked[i] = true; }
  }
  return { names, picked };
}
function pickedWinner(m, path, pickOf) {
  const real = m.opps.find((o) => o.win);
  if (real) return real.team || real.label;
  return pickOf(path) || null;
}

/**
 * Standings tables that only aggregate smaller tables of the same event (an overall table over its groups) repeat
 * the same matches: drop any table whose teams strictly contain another table's teams.
 */
export function countedStages(ev) {
  const sets = ev.stages.map((s) => (s.type === 'standings' ? new Set(s.rows.map((r) => r.team).filter(Boolean)) : null));
  const contains = (a, b) => a.size > b.size && [...b].every((t) => a.has(t));
  return ev.stages.filter((s, i) => !sets[i] || !sets.some((o, j) => j !== i && o && o.size && contains(sets[i], o)));
}

/** Events without dates (points races) sit at the end of the last event feeding them. */
function feedersEnd(data, id) {
  const ends = data.edges.filter((e) => e.to === id).map((e) => data.events.find((x) => x.id === e.from)?.edate).filter(Boolean).sort();
  return ends.at(-1) || null;
}

/**
 * How a team reached an event: follow its entrant slot back through the qualification links, earliest first.
 * Stops at an invite, an open entry or a page outside the season.
 */
export function roadTo(data, team, targetId) {
  const byId = new Map(data.events.map((e) => [e.id, e]));
  const road = [];
  const seen = new Set();
  let id = targetId;
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id);
    const ev = byId.get(id);
    road.unshift({ id, via: null });
    const slot = ev.entrants.find((x) => x.team === team);
    if (!slot?.from) break;
    road[0].via = { event: slot.from.event, place: slot.from.place };
    if (byId.get(slot.from.event)?.external) { road.unshift({ id: slot.from.event, via: null }); break; }
    id = slot.from.event;
  }
  return road;
}
