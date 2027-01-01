// Pure decisions for keeping season data current from Liquipedia's recent-changes feed (no I/O here; see scripts/watch.mjs).

const H = 36e5;

/** Bracket ids a rendered page shows matches of. Match pages are titled "Match:ID_<bracket>_R01-M001". */
export function bracketIds(html) {
  const out = new Set();
  for (const m of String(html).matchAll(/Match:ID[_ ]([A-Za-z0-9]+)[_ ](?:R\d+-M\d+|RxM\w+|\d{4}\b)/g)) out.add(m[1]);
  return out;
}

/**
 * What a batch of edits means for the tree.
 *   changes: [{ ns, title }] from recentChanges; pageSeason: Map(page title -> season) for every page the tree renders;
 *   bracketPage: Map(bracket id -> page title that shows it); seasons: seasons being kept current.
 * Returns { pages: Set(title) to render again, rediscover: Set(season) whose graph (events, slots, links) may have changed }.
 * A result lands on a match page: the page showing that bracket renders again. An edit to an event or stage page, or
 * a new page under a season, can change who qualifies where, so that season is read again too.
 */
export function planChanges(changes, { pageSeason, bracketPage, seasons }) {
  const pages = new Set(), rediscover = new Set();
  for (const c of changes) {
    if (c.ns === 130) {
      const id = c.title.match(/^Match:ID[_ ]([A-Za-z0-9]+)[_ ]/)?.[1];
      const page = id && bracketPage.get(id);
      if (page) pages.add(page);
      continue;
    }
    if (c.ns !== 0) continue;
    if (pageSeason.has(c.title)) { pages.add(c.title); rediscover.add(pageSeason.get(c.title)); continue; }
    const s = seasons.find((x) => c.title.startsWith(`VCT/${x}/`) || c.title === `VCT/${x}`);
    if (s) rediscover.add(s);
  }
  return { pages, rediscover };
}

/**
 * How old a render may get before it is fetched again even without a recorded edit: a safety net for changes the
 * feed doesn't show (template or data changes rendered into the page). Live events: 30 min; starting within a month:
 * 6 h; otherwise only when edited.
 */
export function staleAfter(ev, now) {
  const s = ev.sdate ? Date.parse(ev.sdate) : null;
  if (isLive(ev, now)) return 0.5 * H;
  if (s && now < s && s - now < 30 * 24 * H) return 6 * H;
  return Infinity;
}

/** From a day before an event starts until three days after it ends (late results and corrections). */
export function isLive(ev, now) {
  const s = ev.sdate ? Date.parse(ev.sdate) : null, e = ev.edate ? Date.parse(ev.edate) : null;
  return Boolean(s && e && now >= s - 24 * H && now <= e + 72 * H);
}

/**
 * The pages a season renders: each event page and its stage pages, once each. A page can be both an event and another
 * event's stage page; it is kept as the event, whose revision is known (the render cache is keyed on it).
 * Returns Map(title -> { ev, revid }).
 */
export function pagesOf(graph) {
  const out = new Map();
  for (const ev of graph.events.filter((e) => e.exists && !e.external)) {
    for (const [title, revid] of [[ev.page, ev.revid ?? null], ...ev.stagePages.map((s) => [s, null])]) {
      if (!out.has(title) || revid != null) out.set(title, { ev, revid });
    }
  }
  return out;
}

/** Same season data apart from when it was generated. */
export const sameData = (a, b) => Boolean(a && b) && JSON.stringify({ ...a, generated: null }) === JSON.stringify({ ...b, generated: null });
