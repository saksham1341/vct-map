// Team rosters, read from the participant cards of the season's main events and of the regional qualifiers for them.
// The cards say which teams there are; who plays for them is whoever is signed to the team (signed(), below).
const MAIN = new Set(['kickoff', 'cup', 'stage', 'masters', 'champions']);
// the rounds before a region's own final are open to anyone, so they are left out
const OPEN_ROUND = /\/(Qualifier \d+|Open Qualifiers?( \d+)?|Open Playoffs|Play-Ins)(\/|$)/i;
const EARLY = 7 * 864e5; // an event's cards count from a week before it starts
const FULL = 5;
const odd = (s) => typeof s !== 'string' || !s || s.length > 60 || /[|:]/.test(s);

/**
 * Each team's current players: the cards of its latest event that has started or starts within a week; a team's first
 * main event counts even before that. `tier` is 'vct' for a team that is in a main event, else 'qualifier'. Someone on
 * two teams' cards is on the team with the later ones.
 * events: [{ id, kind, region, sdate, entrants: [{ team, players }] }].
 */
export function buildRosters(events, now) {
  const use = events.filter((e) => e.sdate && (MAIN.has(e.kind) || (e.kind === 'qualifier' && !OPEN_ROUND.test(e.id)))).sort((a, b) => a.sdate.localeCompare(b.sdate));
  const teams = new Map();
  for (const e of use) {
    const main = MAIN.has(e.kind), due = Date.parse(e.sdate) <= now + EARLY;
    for (const { team, players } of e.entrants) {
      if (!team || !players?.length) continue;
      const had = teams.get(team), vct = had?.tier === 'vct';
      if (!due && !(main && !vct)) continue;
      if (!main && (players.length < FULL || odd(team) || players.some((p) => odd(p.id) || odd(p.name)))) continue; // small teams' cards are edited less carefully
      teams.set(team, { team, region: e.region || had?.region || null, event: e.id, tier: main || vct ? 'vct' : 'qualifier', players: main ? players : players.slice(0, FULL), at: e.sdate });
    }
  }
  const on = new Map(), order = (t) => `${t.tier === 'vct' ? 1 : 0}${t.at}`;
  for (const t of [...teams.values()].sort((a, b) => (order(a) < order(b) ? 1 : -1))) for (const p of t.players) if (!on.has(p.id)) on.set(p.id, t.team);
  return [...teams.values()].map(({ at, ...t }) => ({ ...t, players: t.players.filter((p) => on.get(p.id) === t.team) }))
    .filter((t) => t.players.length >= (t.tier === 'vct' ? 1 : FULL - 1)).sort((a, b) => a.team.localeCompare(b.team));
}

const page = (id) => id.charAt(0).toUpperCase() + id.slice(1); // the wiki's page names don't tell 'bang' from 'Bang'
const HALF_YEAR = 182 * 864e5;
const PLAYS = /^(loan(ed)?|captain|igl|in-game leader|)$/i;

/**
 * Rosters by who is signed: `squads` has each team's squad from its own page, { <team>: [{ id, name, role, joined }] }.
 * The event's list stays for a team whose page is empty or wasn't kept up, and adds to a squad of fewer than five.
 * Players keep the id and order of the event's list; new ones come last. same: { <page>: <page it moved to> };
 * Whoever the team's page says has left is out, however few that leaves: left: { <team>: { <page>: <date> } }, counted from half a year
 * before the event, so that someone who came back after leaving years ago stays. since(team): when the event of a team's list started.
 */
export function signed(rosters, squads, { same = {}, since = () => '', left = {} } = {}) {
  const key = (id) => { const p = page(id); return Object.hasOwn(same, p) ? page(same[p]) : p; }, on = new Map();
  const ids = new Map(rosters.flatMap((t) => t.players.map((p) => [key(p.id), p.id]))); // also for someone who changes teams
  const made = rosters.map((t) => {
    const start = Date.parse(String(since(t) || '').slice(0, 10)), from = start ? new Date(start - HALF_YEAR).toISOString().slice(0, 10) : '';
    const gone = new Set(Object.entries(Object.hasOwn(left, t.team) ? left[t.team] : {}).filter(([, at]) => at >= from).map(([id]) => key(id)));
    const squad = (Object.hasOwn(squads, t.team) ? squads[t.team] : []).filter((p) => PLAYS.test(p.role) && !odd(p.id) && !odd(p.name));
    const by = new Map(squad.map((p) => [key(p.id), p])), cards = t.players.filter((p) => by.has(key(p.id)) || !gone.has(key(p.id))), listed = cards.filter((p) => by.has(key(p.id))).length;
    const old = listed * 2 < cards.length && squad.every((p) => p.joined < String(since(t) || '').slice(0, 10));
    const use = old ? new Map() : by, full = use.size >= FULL, had = new Set(t.players.map((p) => key(p.id)));
    return { t, use, players: [...cards.filter((p) => !full || use.has(key(p.id))), ...[...use].filter(([k]) => !had.has(k)).map(([k, { id, name }]) => ({ id: ids.get(k) ?? id, name }))] };
  });
  for (const { t, use, players } of made) for (const p of players) { const k = key(p.id), rank = use.has(k) ? `1${use.get(k).joined}` : '0'; if (!on.has(k) || rank > on.get(k).rank) on.set(k, { rank, team: t.team }); }
  return made.map(({ t, players }) => ({ ...t, players: players.filter((p) => on.get(key(p.id)).team === t.team) })).filter((t) => t.players.length);
}

/** What GET /api/rosters/<season>.json answers; null while the season's data has no rosters. */
export function rostersReply(data) {
  return data?.rosters?.length ? { season: data.season, generated: data.generated, attribution: data.attribution, teams: data.rosters } : null;
}
