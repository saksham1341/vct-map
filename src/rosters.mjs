// Team rosters, read from the participant cards of the season's main events and of the regional qualifiers for them.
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

/** What GET /api/rosters/<season>.json answers; null while the season's data has no rosters. */
export function rostersReply(data) {
  return data?.rosters?.length ? { season: data.season, generated: data.generated, attribution: data.attribution, teams: data.rosters } : null;
}
