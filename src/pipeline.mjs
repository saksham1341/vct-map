// The watcher, independent of where it runs: a Node process (scripts/watch.mjs) or a Cloudflare Durable Object
// (worker/index.js). One unit of work per step(): read a season's structure, poll recent changes, or render one page.
// State lives in a small key-value store, so a host can stop and resume at any step.
// Teams' colours are read from their logos when nothing else is due.
//
// What it does (README "Staying live"): one recent-changes query a minute while an event is live (else every 5 min); a result on a match page renders the page
// showing that bracket; event/stage page edits and new season pages read the season again; edited pages render again
// FOLLOW_UPS later (Riot map data fills in at render time); other live pages refresh every 30 min. Liquipedia's limits
// (1 request / 2 s, 1 render / 30 s) are kept by the client, also across restarts (the last render time is stored).
import { discover } from './season.mjs';
import { readHtml } from './html.mjs';
import { assemble } from './assemble.mjs';
import { signed } from './rosters.mjs';
import { logoColours } from './logo.mjs';
import { TEAM_COLOURS } from './team-colours.mjs';
import { normTitle } from './lp-client.mjs';
import { readMatchPage, readInline, played, walkover, shown, AHEAD, KEPT, GIVE_UP } from './matches.mjs';
import { bracketIds, planChanges, staleAfter, isLive, pagesOf } from './watch.mjs';

const GRAPH_FORMAT = 2; // raise when more is read from the wiki: seasons saved before that are read again at once (2: players)
export const POLL = 60e3, IDLE_POLL = 5 * 6e4, FOLLOW_UPS = [5 * 6e4, 15 * 6e4], REDISCOVER_EVERY = 6 * 36e5, PARSE_GAP = 30.5e3;
// who is signed: every team once a day, and after an edit to the transfer log, at most once in 30 minutes
const SQUADS = 25, SQUAD_AGE = 24 * 36e5, SQUAD_GAP = 30 * 6e4, SQUAD_RETRY = 15 * 6e4, TRANSFERS = /^Player Transfers\//, PLAIN = /^[^|{}[\]<>]+$/;
// every team's page is looked at once a week: a logo is read when it is a different file than last time
const MATCH_RETRY = 90e3, INLINE_RETRY = 5 * 6e4; // a finished match whose numbers aren't all there yet
const LOGO_AGE = 7 * 864e5, LOGO_RETRY = 36e5;

/** Cheap fingerprint of a season's data (to tell whether it changed), `generated` left out. */
export function fingerprint(data) {
  const s = JSON.stringify({ ...data, generated: null });
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${(h >>> 0).toString(36)}.${s.length}`;
}

/**
 * store: { get(key) -> value | undefined, put(key, value) } (JSON values, may be async).
 * Keys: 'state' { since, seen, lastParse, queue, followUps }, 'graph:<season>' { graph, at, format }, 'page:<title>'
 * { season, revid, at, parsed, brackets }, 'squads' { teams: { <team>: { squad, at, tag, left } }, same: { <page>: <page> }, edited },
 * 'colours' { <team>: { c: [main, second] | null, url, at } }, 'sig:<season>' fingerprint of the data last handed out.
 */
export class Watcher {
  constructor({ client, store, seasons, plans = {}, log = () => {}, now = () => Date.now(), discoverFn = discover, assembleFn = assemble, signed = true }) {
    Object.assign(this, { client, store, seasons: seasons.map(String), plans, log, now, discoverFn, assembleFn, signed });
    this.ready = false;
    this.graphs = new Map(); // season -> { graph, at }
    this.pages = new Map(); // title -> { season, ev, revid, at, parsed }
    this.bracketPage = new Map();
    this.pageSeason = new Map();
    this.logos = new Map(); // team -> { season, url } whose logo is still to be read
    this.unsigned = new Map(); // team -> season, squads still to be read
    this.played = {}; this.toRead = new Map(); // matches whose players' numbers are still to be read
    this.dirty = new Set(); // seasons to assemble again
    this.rediscover = new Set(this.seasons);
  }

  async init() {
    const s = (await this.store.get('state')) || {};
    this.since = s.since || new Date(this.now() - 10 * 6e4).toISOString();
    this.seen = new Set(s.seen || []);
    this.queue = new Set(s.queue || []);
    this.followUps = new Map(s.followUps || []);
    this.colours = (await this.store.get('colours')) || {};
    this.squads = (await this.store.get('squads')) || { teams: {}, same: {}, edited: 0 };
    this.squadTry = 0;
    this.played = s.played || {}; // finished matches: { seen, players | none }
    this.lastPoll = 0;
    this.client.lastParse = Math.max(this.client.lastParse || 0, s.lastParse || 0);
    for (const season of this.seasons) {
      const g = await this.store.get(`graph:${season}`);
      if (!g) continue;
      this.graphs.set(season, g);
      if (g.format === GRAPH_FORMAT && this.now() - g.at < REDISCOVER_EVERY) this.rediscover.delete(season);
      await this.#index(season, g.graph);
    }
    for (const t of this.queue) if (!this.pages.has(t)) this.queue.delete(t); // of a season no longer watched
    this.ready = true;
  }

  async #save() {
    await this.store.put('state', { since: this.since, seen: [...this.seen], lastParse: this.client.lastParse, queue: [...this.queue], followUps: [...this.followUps], played: this.played });
  }

  /** Track a season's pages, with what the store already has of them. */
  async #index(season, graph) {
    for (const [t, p] of this.pages) if (p.season === season) { this.pages.delete(t); this.pageSeason.delete(t); }
    for (const [title, { ev, revid }] of pagesOf(graph)) {
      const hit = await this.store.get(`page:${title}`);
      const fresh = hit && hit.revid === revid;
      this.pages.set(title, { season, ev, revid, at: fresh ? hit.at : 0, parsed: fresh ? hit.parsed : null });
      this.pageSeason.set(title, season);
      for (const id of hit?.brackets || []) this.bracketPage.set(id, title);
    }
    this.dirty.add(season);
  }

  /**
   * How often to ask Liquipedia for recent changes: every minute while results can come in (an event is live) or an
   * edit is still being followed up; otherwise every 5 minutes (announcements and new pages, nothing urgent).
   */
  #pollEvery(now) {
    if (this.queue.size || this.followUps.size) return POLL;
    for (const p of this.pages.values()) if (isLive(p.ev, now)) return POLL;
    return IDLE_POLL;
  }

  /** Pages that must render before their season can be put together: never rendered, or a new revision. */
  #missing() { for (const [t, p] of this.pages) if (!p.parsed) return t; return null; }

  /** The page most worth a render slot, with why: an edited one, a due follow-up, else the stalest live page past 30 min. */
  #nextRender(now) {
    const miss = this.#missing();
    if (miss) return [miss, 'not rendered yet or new revision'];
    for (const t of this.queue) if (this.pages.has(t)) return [t, 'edited'];
    for (const [t, due] of this.followUps) {
      if (!this.pages.has(t)) { this.followUps.delete(t); continue; }
      if (due[0] <= now) return [t, 'follow-up after edit'];
    }
    let best = null;
    for (const [t, p] of this.pages) if (isLive(p.ev, now) && now - p.at >= staleAfter(p.ev, now) && (!best || p.at < this.pages.get(best).at)) best = t;
    return best ? [best, 'live, render over 30 min old'] : null;
  }

  async #render(title, why) {
    const p = this.pages.get(title);
    this.log(`render ${title} (${why})`);
    const { html, at } = await this.client.render(title, { force: true, revid: p.revid });
    const parsed = readHtml(html);
    const brackets = [...bracketIds(html)];
    brackets.forEach((id) => this.bracketPage.set(id, title));
    Object.assign(p, { parsed, at });
    await this.store.put(`page:${title}`, { season: p.season, revid: p.revid, at, parsed, brackets });
    this.dirty.add(p.season);
    if (why === 'edited') { this.queue.delete(title); this.followUps.set(title, FOLLOW_UPS.map((d) => at + d)); }
    if (why === 'follow-up after edit') { const due = this.followUps.get(title); due.shift(); if (!due.length) this.followUps.delete(title); }
  }

  /** Rosters are who is signed. A team is left out until its squad has been looked at; before the first look there are no rosters at all. */
  #sign(season, data) {
    if (!data.rosters || !this.signed || !this.client.squads) return data;
    this.listed = (this.listed || new Map()).set(season, data.rosters.map((t) => [t.team, t.players.map((p) => p.id)]));
    this.#squadsDue();
    const known = data.rosters.filter((t) => Object.hasOwn(this.squads.teams, t.team));
    if (!this.squads.all && data.rosters.length) { const { rosters, ...rest } = data; return rest; }
    const start = new Map((this.graphs.get(season)?.graph.events || []).map((e) => [e.id, e.sdate]));
    return { ...data, rosters: signed(known, Object.fromEntries(known.map((t) => [t.team, this.squads.teams[t.team].squad])), { same: this.squads.same, since: (t) => start.get(t.event), left: Object.fromEntries(known.map((t) => [t.team, this.squads.teams[t.team].left || {}])) }).map((t) => { const { tag } = this.squads.teams[t.team]; return tag ? { ...t, tag } : t; }) };
  }
  /** Matches of these days, with the players' numbers once a finished one has them. What is missing is noted for #readMatch. */
  #matched(season, data, pages) {
    const now = this.now(), all = new Map(), teams = data.rosters && new Set(data.rosters.map((t) => t.team));
    for (const [title, p] of pages) for (const m of p.parsed.matches || []) if (m.at > now - KEPT && m.at < now + AHEAD && (!teams || m.teams.some((t) => teams.has(t)))) { const old = all.get(m.id); all.set(m.id, { ...m, over: m.over || Boolean(old?.over), on: [...(old?.on || []), title] }); }
    if (!all.size) return data;
    for (const m of all.values()) {
      if (!m.over) { delete this.played[m.id]; continue; }
      const was = (this.played[m.id] ??= { seen: now });
      if (!was.players && !was.none) this.toRead.set(m.id, { ...m, season, next: this.toRead.get(m.id)?.next ?? 0 });
    }
    for (const id of Object.keys(this.played)) if (this.played[id].seen < now - 2 * KEPT) delete this.played[id];
    return { ...data, matches: [...all.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).map((m) => shown(m, this.played[m.id])) };
  }
  /** Read one finished match. Numbers that aren't complete yet are looked for again, for a few hours at most. */
  async #readMatch(id) {
    const m = this.toRead.get(id), was = this.played[id], now = this.now(), late = was && now - was.seen >= GIVE_UP, maps = played(m.score);
    if (!was) { this.toRead.delete(id); return `match ${id}: no longer over`; }
    let got = null;
    if (maps) try {
      if (m.page) got = readMatchPage((await this.client.render(`Match:ID_${id}`, { force: true })).html);
      else { const texts = await this.client.wikitext(m.on, 1); got = [...texts.values()].map((t) => readInline(t.text, id)).sort((a, b) => b.maps - a.maps)[0]; }
    } catch (e) { this.log(`match ${id}: ${e.message}`); }
    if (got?.players.length && (got.maps >= maps || late)) was.players = got.players; else if (walkover(m.score) || late) was.none = true;
    if (was.players || was.none) { this.toRead.delete(id); this.dirty.add(m.season); } else m.next = now + (m.page ? MATCH_RETRY : INLINE_RETRY);
    return `match ${id}: ${was.players ? 'read' : was.none ? 'has no numbers' : 'not complete yet'}`;
  }
  #nextMatch(now) { let best = null; for (const [id, m] of this.toRead) if (m.next <= now && (!best || m.next < this.toRead.get(best).next)) best = id; return best; }
  /** Note whose squad is to be read: never seen, a day old, or older than the last edit of the transfer log. */
  #squadsDue() {
    const now = this.now();
    for (const [season, teams] of this.listed || []) for (const [team] of teams) {
      const { at, tag, left } = this.squads.teams[team] || {};
      if (at == null || tag === undefined || left === undefined || now - at >= SQUAD_AGE || (at < this.squads.edited && now - at >= SQUAD_GAP)) this.unsigned.set(team, season);
    }
  }
  /** Where a team's page lacks someone the event lists, did they leave? Asked only for those not known to have left; if it fails, what was known stays. */
  async #whoLeft(teams, got, cards) {
    const real = (id) => { const p = normTitle(id); return normTitle(this.squads.same[p] ?? p); };
    const ask = teams.filter((t, i) => { const here = new Set([...got[i].map((p) => p.id), ...Object.keys(this.squads.teams[t]?.left || {})].map(real)); return got[i].length && (cards.get(t) || []).some((id) => !here.has(real(id))); });
    if (!ask.length || !this.client.former) return new Map();
    try { const left = await this.client.former(ask); return new Map(ask.map((t, i) => [t, left[i]])); } catch (e) { this.log(`former squads: ${e.message}`); return new Map(); }
  }
  async #readSquads() {
    const now = this.now(), teams = [...this.unsigned.keys()].filter((t) => PLAIN.test(t)).slice(0, SQUADS);
    for (const t of [...this.unsigned.keys()].filter((t) => !PLAIN.test(t))) { this.squads.teams[t] = { squad: [], at: now, tag: null, left: {} }; this.unsigned.delete(t); }
    try {
      const got = teams.length ? await this.client.squads(teams) : [];
      const pages = new Set(got.flat().map((p) => normTitle(p.id))), cards = new Map([...(this.listed || new Map()).values()].flat()), lost = teams.flatMap((t, i) => (got[i].length ? cards.get(t) || [] : [])).filter((id) => !pages.has(normTitle(id)));
      if (lost.length) for (const [from, to] of await this.client.redirects(lost)) this.squads.same[from] = to;
      const gone = await this.#whoLeft(teams, got, cards);
      teams.forEach((t, i) => { const old = this.squads.teams[t]; this.squads.teams[t] = { squad: got[i].length || !old ? got[i] : old.squad, at: now, tag: got.tags?.[i] ?? old?.tag ?? null, left: gone.get(t) || old?.left || {} }; this.unsigned.delete(t); });
    } catch (e) { this.log(`squads: ${e.message}; trying again in 15 minutes`); this.squadTry = now + SQUAD_RETRY; return 'squads failed'; }
    if (!this.unsigned.size) this.squads.all = true; // the first round is done
    await this.store.put('squads', this.squads);
    if (!this.unsigned.size) for (const s of this.listed.keys()) this.dirty.add(s);
    return `squads of ${teams.length} teams`;
  }

  /** Teams carry their colours. A new team is left out of the rosters until its logo has been looked at, a minute or so. */
  #colour(season, data) {
    if (!data.rosters || !this.client.teamLogos) return data;
    const due = (e) => !e || this.now() - e.at >= LOGO_AGE;
    const hand = (team) => Object.hasOwn(TEAM_COLOURS, team) && TEAM_COLOURS[team];
    for (const { team } of data.rosters) if (!hand(team) && !this.logos.has(team) && due(this.colours[team])) this.logos.set(team, { season, url: null });
    return { ...data, rosters: data.rosters.filter((t) => hand(t.team) || this.colours[t.team]).map((t) => ({ ...t, colours: hand(t.team) || this.colours[t.team].c })) };
  }

  /** Look up where the next logos are, or read one. Once none are left, their seasons go out again with the colours. */
  async #logo() {
    const find = [...this.logos].filter(([, l]) => !l.url).slice(0, 50).map(([t]) => t), done = (team, c) => {
      const old = this.colours[team], l = this.logos.get(team);
      this.colours[team] = { c: c || old?.c || null, url: (c && l.url) || old?.url || null, at: this.now() };
      this.coloured = (this.coloured || new Set()).add(l.season);
      this.logos.delete(team);
    };
    const [team, l] = find.length ? [] : [...this.logos][0];
    try {
      if (find.length) { const urls = await this.client.teamLogos(find); for (const t of find) if (urls.has(t) && urls.get(t) !== this.colours[t]?.url) this.logos.get(t).url = urls.get(t); else done(t, null); }
      else { const file = await this.client.image(l.url); done(team, file && logoColours(file, team)); }
    } catch (e) { // colours can wait, teams and results can't: let every team go on without, and try again with the next full read, within 6 hours
      this.log(`logos: ${e.message}; trying again when the seasons are next read`);
      for (const t of [...this.logos.keys()]) { done(t, null); this.colours[t].at = this.now() - LOGO_AGE + LOGO_RETRY; }
    }
    await this.#logosDone();
    return find.length ? `find ${find.length} logos` : `logo of ${team}`;
  }
  async #logosDone() {
    await this.store.put('colours', this.colours);
    if (this.logos.size) return;
    for (const s of this.coloured || []) this.dirty.add(s);
    this.coloured = null;
  }

  async #discover(season) {
    const graph = await this.discoverFn(this.client, season, this.plans[season] || null, (m) => this.log(`[${season}] ${m}`));
    const g = { graph, at: this.now(), format: GRAPH_FORMAT };
    this.graphs.set(season, g);
    await this.store.put(`graph:${season}`, g);
    await this.#index(season, graph);
    this.rediscover.delete(season);
  }

  async #poll() {
    this.lastPoll = this.now();
    const changes = (await this.client.recentChanges(this.since)).filter((c) => !this.seen.has(c.rcid));
    if (changes.length) {
      this.since = changes.at(-1).timestamp;
      this.seen = new Set(changes.filter((c) => c.timestamp === this.since).map((c) => c.rcid)); // rcstart is inclusive
      const plan = planChanges(changes, { pageSeason: this.pageSeason, bracketPage: this.bracketPage, seasons: this.seasons });
      plan.pages.forEach((t) => this.queue.add(t));
      plan.rediscover.forEach((s) => this.rediscover.add(s));
      if (changes.some((c) => c.ns === 0 && TRANSFERS.test(c.title))) { this.squads.edited = this.now(); await this.store.put('squads', this.squads); }
      this.log(`poll: ${changes.length} edits, ${plan.pages.size} pages to render, ${plan.rediscover.size} seasons to read again`);
    } else this.log('poll: no edits');
    for (const [s, g] of this.graphs) if (this.now() - g.at >= REDISCOVER_EVERY) this.rediscover.add(s);
  }

  /**
   * One unit of work. Returns { did, wait }: what it did (null: nothing due) and how long until the next step is worth
   * taking. Seasons whose data changed are then available from changed().
   */
  async step() {
    if (!this.ready) await this.init();
    const now = this.now();
    let did = null;
    if (this.rediscover.size) { const s = [...this.rediscover][0]; await this.#discover(s); did = `read ${s}`; }
    else if (now - this.lastPoll >= this.#pollEvery(now)) { await this.#poll(); did = 'poll'; }
    else {
      const next = this.#nextRender(now);
      const slot = (this.client.lastParse || 0) + PARSE_GAP;
      if (!this.#missing()) this.#squadsDue();
      // results first, but a long run of them doesn't keep squads waiting: they take every other turn
      const squads = this.unsigned.size && now >= this.squadTry && (!next || (!this.#missing() && !this.squadTurn));
      const match = this.#missing() ? null : this.#nextMatch(now), free = match && (!this.toRead.get(match).page || !played(this.toRead.get(match).score)); // wikitext costs no render
      if (match && (free || slot <= now)) did = await this.#readMatch(match); // people wait for these
      else if (squads && slot <= now) { this.squadTurn = true; did = await this.#readSquads(); }
      else if (next && slot <= now) { this.squadTurn = false; await this.#render(...next); did = `render ${next[0]}`; }
      else if (this.logos.size) did = await this.#logo();
    }
    await this.#save();
    const after = this.now();
    const pending = this.rediscover.size || this.#nextRender(after) || (this.unsigned.size && after >= this.squadTry);
    const untilPoll = this.lastPoll + this.#pollEvery(after) - after;
    const untilSlot = pending ? (this.client.lastParse || 0) + PARSE_GAP - after : Infinity;
    const match = this.#nextMatch(Infinity), untilMatch = match ? Math.max(this.toRead.get(match).next - after, this.toRead.get(match).page ? (this.client.lastParse || 0) + PARSE_GAP - after : 0) : Infinity;
    return { did, wait: Math.max(0, this.rediscover.size || this.logos.size ? 0 : Math.min(untilPoll, untilSlot, untilMatch)) };
  }

  /**
   * Seasons whose data changed since last asked: [{ season, data }]. A season is put together only once every page
   * it needs has rendered.
   */
  async changed() {
    const out = [];
    for (const season of [...this.dirty]) {
      const g = this.graphs.get(season);
      const mine = [...this.pages].filter(([, p]) => p.season === season);
      if (!g || mine.some(([, p]) => !p.parsed)) continue;
      this.dirty.delete(season);
      const data = this.#matched(season, this.#colour(season, this.#sign(season, this.assembleFn(g.graph, new Map(mine.map(([t, p]) => [t, p.parsed])), { now: this.now(), sources: this.plans[season]?.sources || [] }))), mine);
      const sig = fingerprint(data);
      if (sig === (await this.store.get(`sig:${season}`))) continue;
      await this.store.put(`sig:${season}`, sig);
      out.push({ season, data });
    }
    return out;
  }
}
