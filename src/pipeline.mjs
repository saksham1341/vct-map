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
import { logoColours } from './logo.mjs';
import { TEAM_COLOURS } from './team-colours.mjs';
import { bracketIds, planChanges, staleAfter, isLive, pagesOf } from './watch.mjs';

const GRAPH_FORMAT = 2; // raise when more is read from the wiki: seasons saved before that are read again at once (2: players)
export const POLL = 60e3, IDLE_POLL = 5 * 6e4, FOLLOW_UPS = [5 * 6e4, 15 * 6e4], REDISCOVER_EVERY = 6 * 36e5, PARSE_GAP = 30.5e3;
// every team's page is looked at once a week: a logo is read when it is a different file than last time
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
 * { season, revid, at, parsed, brackets }, 'colours' { <team>: { c: [main, second] | null, url, at } }, 'sig:<season>' fingerprint of the data last handed out.
 */
export class Watcher {
  constructor({ client, store, seasons, plans = {}, log = () => {}, now = () => Date.now(), discoverFn = discover, assembleFn = assemble }) {
    Object.assign(this, { client, store, seasons: seasons.map(String), plans, log, now, discoverFn, assembleFn });
    this.ready = false;
    this.graphs = new Map(); // season -> { graph, at }
    this.pages = new Map(); // title -> { season, ev, revid, at, parsed }
    this.bracketPage = new Map();
    this.pageSeason = new Map();
    this.logos = new Map(); // team -> { season, url } whose logo is still to be read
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
    this.lastPoll = 0;
    this.client.lastParse = Math.max(this.client.lastParse || 0, s.lastParse || 0);
    for (const season of this.seasons) {
      const g = await this.store.get(`graph:${season}`);
      if (!g) continue;
      this.graphs.set(season, g);
      if (g.format === GRAPH_FORMAT && this.now() - g.at < REDISCOVER_EVERY) this.rediscover.delete(season);
      await this.#index(season, g.graph);
    }
    this.ready = true;
  }

  async #save() {
    await this.store.put('state', { since: this.since, seen: [...this.seen], lastParse: this.client.lastParse, queue: [...this.queue], followUps: [...this.followUps] });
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
      if (next && slot <= now) { await this.#render(...next); did = `render ${next[0]}`; }
      else if (this.logos.size) did = await this.#logo();
    }
    await this.#save();
    const after = this.now();
    const pending = this.rediscover.size || this.#nextRender(after);
    const untilPoll = this.lastPoll + this.#pollEvery(after) - after;
    const untilSlot = pending ? (this.client.lastParse || 0) + PARSE_GAP - after : Infinity;
    return { did, wait: Math.max(0, this.rediscover.size || this.logos.size ? 0 : Math.min(untilPoll, untilSlot)) };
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
      const data = this.#colour(season, this.assembleFn(g.graph, new Map(mine.map(([t, p]) => [t, p.parsed])), { now: this.now(), sources: this.plans[season]?.sources || [] }));
      const sig = fingerprint(data);
      if (sig === (await this.store.get(`sig:${season}`))) continue;
      await this.store.put(`sig:${season}`, sig);
      out.push({ season, data });
    }
    return out;
  }
}
