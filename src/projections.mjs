// Projected stage layouts for events whose format Liquipedia has not published yet.
// They use the same shape as parsed stages so the site renders them identically (flagged projected).

const m = (a, b, children = []) => ({ opps: [{ label: a }, { label: b }], children, projected: true });

/** 8-team double elimination (upper QF pairs given in order), as a tree rooted at the grand final. */
export function doubleElim8(seeds) {
  const qf = [0, 1, 2, 3].map((i) => m(seeds[2 * i], seeds[2 * i + 1]));
  const usf = [m(null, null, [qf[0], qf[1]]), m(null, null, [qf[2], qf[3]])];
  const uf = m(null, null, usf);
  const lr1 = [m('Loser UB QF1', 'Loser UB QF2'), m('Loser UB QF3', 'Loser UB QF4')];
  const lr2 = [m('Loser UB SF2', null, [lr1[0]]), m('Loser UB SF1', null, [lr1[1]])];
  const lr3 = m(null, null, lr2);
  const lf = m('Loser UB Final', null, [lr3]);
  return { type: 'bracket', title: 'Playoffs', projected: true, columns: [], roots: [m(null, null, [uf, lf])] };
}

const table = (title, labels, advance) => ({
  type: 'standings', title, projected: true, header: ['#', 'Participant'],
  rows: labels.map((l, i) => ({ rank: null, team: null, label: l, status: null })), note: advance,
});

/**
 * Build projected stages from the event's entrant labels.
 * entrants: [{label, region, seed}] where seed is the placement the team qualified with (1 = best).
 */
export function project(kind, entrants) {
  if (kind === 'masters12') {
    // 2025-26 Masters: the four #1 seeds go straight to playoffs, the other eight play a Swiss stage (top 4 advance)
    const top = entrants.filter((e) => e.seed === 1);
    const rest = entrants.filter((e) => e.seed !== 1);
    const swiss = table('Swiss Stage', rest.map((e) => e.label), 'Top 4 advance to playoffs');
    const seeds = top.flatMap((e, i) => [e.label, `Swiss qualifier ${i + 1}`]);
    return [swiss, doubleElim8(seeds)];
  }
  if (kind === 'champions16') {
    // 2025 Champions: four GSL groups of four (one team per region, illustrative draw), top 2 to an 8-team double elim
    const regions = [...new Set(entrants.map((e) => e.region))];
    const groups = 'ABCD'.split('').map((g, gi) => table(`Group ${g}`,
      regions.map((r, ri) => entrants.filter((e) => e.region === r)[(gi + ri) % 4]?.label).filter(Boolean), 'Top 2 advance'));
    const seeds = ['Group A 1st', 'Group B 2nd', 'Group B 1st', 'Group A 2nd', 'Group C 1st', 'Group D 2nd', 'Group D 1st', 'Group C 2nd'];
    return [...groups, doubleElim8(seeds)];
  }
  return [];
}

export const PROJECTION_NOTES = {
  masters12: 'Format not published yet. Shown: the 2025–26 Masters format — #1 seeds straight to playoffs, the other 8 play a Swiss stage (top 4 advance), then 8-team double elimination.',
  champions16: 'Format not published yet. Shown: the 2025 Champions format — four 4-team double-elimination groups (illustrative draw), top 2 to 8-team double elimination.',
};
