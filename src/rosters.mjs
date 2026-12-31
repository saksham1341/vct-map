// Team rosters, read from the participant cards of the season's main events.
const KINDS = new Set(['kickoff', 'cup', 'stage', 'masters', 'champions']);
const EARLY = 7 * 864e5; // an event's cards count from a week before it starts

/**
 * Each team's current players: the cards of its latest event that has started or starts within a week. Before any
 * has, the earliest event's cards. events: [{ id, kind, region, sdate, entrants: [{ team, players }] }].
 */
export function buildRosters(events, now) {
  const main = events.filter((e) => KINDS.has(e.kind) && e.sdate).sort((a, b) => a.sdate.localeCompare(b.sdate));
  const teams = new Map();
  for (const e of main) {
    const due = Date.parse(e.sdate) <= now + EARLY;
    for (const { team, players } of e.entrants) {
      if (!team || !players?.length) continue;
      const had = teams.get(team);
      if (had && !due) continue;
      teams.set(team, { team, region: e.region || had?.region || null, event: e.id, players });
    }
  }
  return [...teams.values()].sort((a, b) => a.team.localeCompare(b.team));
}

/** What GET /api/rosters/<season>.json answers; null while the season's data has no rosters. */
export function rostersReply(data) {
  return data?.rosters?.length ? { season: data.season, generated: data.generated, attribution: data.attribution, teams: data.rosters } : null;
}
