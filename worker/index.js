// The whole site on Cloudflare: static pages (site/, served as assets), season data and live updates.
//   GET  /api/data/index.json        seasons that exist
//   GET  /api/data/<season>.json     a season's data (ETag = version; edge-cached a minute, live pages catch up by patches)
//   GET  /api/rosters/<season>.json  each team's current players (edge-cached a minute)
//   GET  /api/matches/<season>.json  matches of these days: start, result, players' numbers (edge-cached a minute)
//   GET  /api/live/<season>?v=<n>    WebSocket: changes since version n, then each change as it happens
//   GET  /api/status                 what the watcher is doing (next step, last step, recent log lines)
//   GET  /api/admin/pages            stored page renders (Bearer PUBLISH_TOKEN), for a watcher starting with nothing
//   POST /api/publish/<season>       new season data (Authorization: Bearer PUBLISH_TOKEN), from any watcher
// A Season object keeps one season, event by event, and pushes patches (site/patch.js) to open pages. With WATCH=on,
// the watcher (src/pipeline.mjs) also runs here, in the LiveWatcher object, one step per alarm.
import { DurableObject } from 'cloudflare:workers';
import { diffSeason, applyPatch } from '../site/patch.js';
import { Watcher } from '../src/pipeline.mjs';
import { LiquipediaClient } from '../src/lp-client.mjs';
import { rostersReply } from '../src/rosters.mjs';
import { matchesReply } from '../src/matches.mjs';
import plan2027 from '../plans/2027.json';

const PLANS = { 2027: plan2027 }; // plans/<season>.json: add new seasons' files here
const LOG_KEEP = 40; // log lines kept for /api/status
const KEEP_PATCHES = 100; // a page that was away for fewer changes than this catches up by patches, else reloads
const json = (v, init = {}) => new Response(JSON.stringify(v), { ...init, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', ...init.headers } });
const seasonOf = (s) => (/^\d{4}$/.test(s) ? s : null);
const BIG = 1e6; // a patch larger than this isn't kept (stored values are capped at ~2 MB): pages behind it reload
// storage calls take at most 128 keys
async function putAll(storage, entries) { for (let i = 0; i < entries.length; i += 128) await storage.put(Object.fromEntries(entries.slice(i, i + 128))); }
async function deleteAll(storage, keys) { for (let i = 0; i < keys.length; i += 128) await storage.delete(keys.slice(i, i + 128)); }

/**
 * Answer from Cloudflare's cache in this data centre (kept EDGE_TTL), else from `make` (a Durable Object), whose answer
 * (unless null: not cached, 404) is stored. A page that gets data up to EDGE_TTL old loses nothing: its live connection
 * asks for the changes since that version and gets them straight away. Browsers still revalidate every time (ETag).
 */
const EDGE_TTL = 60;
async function edgeCached(req, make) {
  const cache = globalThis.caches?.default, key = new Request(new URL(req.url).toString());
  let res = cache && (await cache.match(key));
  if (!res) {
    const made = await make();
    if (!made) return json({ error: 'no data yet' }, { status: 404 });
    const body = await made.arrayBuffer();
    res = new Response(body, made);
    res.headers.set('cache-control', `public, max-age=${EDGE_TTL}`);
    if (cache) await cache.put(key, res.clone());
  }
  const etag = res.headers.get('etag');
  if (etag && req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'no-cache');
  return out;
}

export class Season extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.snap = null; // { version, data }
  }

  async #load() {
    if (this.snap) return this.snap;
    const meta = await this.ctx.storage.get('meta');
    if (!meta) return (this.snap = { version: 0, data: null });
    const rows = await this.ctx.storage.list({ prefix: 'ev:' });
    const byId = new Map([...rows].map(([k, v]) => [k.slice(3), v]));
    return (this.snap = { version: meta.version, data: { ...meta.top, events: meta.order.map((id) => byId.get(id)) } });
  }

  /** New season data: store what changed and push it to every open page. Returns the version now held. */
  async publish(data) {
    const cur = await this.#load();
    const patch = diffSeason(cur.data, data);
    if (!patch) return cur.version;
    const next = applyPatch(cur.data || { events: [] }, patch);
    const version = cur.version + 1;
    const { events, ...top } = next;
    const msg = JSON.stringify({ type: 'patch', v: version, patch });
    // events first, the version (meta) last: a failure half-way leaves the previous version intact
    await putAll(this.ctx.storage, Object.entries(patch.events).filter(([, e]) => e).map(([id, e]) => [`ev:${id}`, e]));
    await this.ctx.storage.put({ [`patch:${version}`]: msg.length > BIG ? 'big' : patch, meta: { version, order: events.map((e) => e.id), top } });
    await deleteAll(this.ctx.storage, Object.entries(patch.events).filter(([, e]) => !e).map(([id]) => `ev:${id}`));
    if (version > KEEP_PATCHES) await this.ctx.storage.delete(`patch:${version - KEEP_PATCHES}`);
    this.snap = { version, data: next };
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(msg); } catch { /* closing */ } }
    return version;
  }

  async fetch(req) {
    const { version, data } = await this.#load();
    if (req.headers.get('upgrade') === 'websocket') {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      const have = Number(new URL(req.url).searchParams.get('v')) || 0;
      if (have < version) {
        const missed = have >= version - KEEP_PATCHES + 1 && have > 0 ? await this.ctx.storage.get(Array.from({ length: version - have }, (_, i) => `patch:${have + 1 + i}`)) : null;
        if (missed && missed.size === version - have && ![...missed.values()].includes('big')) for (const [k, p] of missed) server.send(JSON.stringify({ type: 'patch', v: Number(k.slice(6)), patch: p }));
        else server.send(JSON.stringify({ type: 'reload', v: version }));
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    if (!data) return json({ error: 'no data for this season yet' }, { status: 404 });
    // picked out here, not in the Worker: reading the whole season is more CPU than a free Worker request gets
    if (new URL(req.url).pathname.startsWith('/api/rosters/')) {
      const reply = rostersReply(data);
      return reply ? json(reply, { headers: { etag: `"r${version}"` } }) : json({ error: 'no rosters yet' }, { status: 404 });
    }
    if (new URL(req.url).pathname.startsWith('/api/matches/')) return json(matchesReply(data), { headers: { etag: `"m${version}"` } });
    const etag = `"v${version}"`;
    if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
    return json(data, { headers: { etag, 'x-version': String(version) } });
  }

  webSocketMessage(ws, msg) { if (msg === 'ping') ws.send('pong'); }
  // complete the closing handshake (1000: the browser's own code may be one that can't be sent back, e.g. 1005)
  webSocketClose(ws) { try { ws.close(1000, 'bye'); } catch { /* already closed */ } }
}

/** The list of seasons. */
export class Hub extends DurableObject {
  async add(season) {
    const s = new Set((await this.ctx.storage.get('seasons')) || []);
    if (!s.has(Number(season))) { s.add(Number(season)); await this.ctx.storage.put('seasons', [...s].sort()); }
  }
  async index() { return { seasons: (await this.ctx.storage.get('seasons')) || [] }; }
}

/** The watcher on Cloudflare: one pipeline step per alarm; changed seasons go to their Season objects. */
export class LiveWatcher extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.lines = [];
    ctx.blockConcurrencyWhile(async () => { this.lines = (await ctx.storage.get('log')) || []; });
    this.#fresh();
  }
  #fresh() {
    const store = { get: (k) => this.ctx.storage.get(k), put: (k, v) => this.ctx.storage.put(k, v) };
    const seasons = String(this.env.SEASONS || '').split(',').map((s) => s.trim()).filter(seasonOf);
    const log = (m) => this.#note(m);
    this.watcher = new Watcher({ client: new LiquipediaClient({ userAgent: this.env.LP_USER_AGENT || undefined, log }), store, seasons, plans: PLANS, log, signed: this.env.SIGNED_ROSTERS === 'on' });
  }
  /** A log line, also kept (the last LOG_KEEP) for /api/status: tail only shows a step's lines once it has finished. */
  #note(m) {
    console.log(m);
    this.lines.push(`${new Date().toISOString().slice(0, 19)}Z ${m}`);
    this.lines = this.lines.slice(-LOG_KEEP);
    return this.ctx.storage.put('log', this.lines);
  }
  async start() { if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now()); }

  /**
   * Every stored page render, for a watcher elsewhere that lacks them (scripts/watch.mjs): [{ title, ... }] as JSON.
   * Built here and passed through by the Worker untouched: ~2 MB of JSON is more CPU than a free Worker request gets.
   */
  async fetch() {
    const rows = await this.ctx.storage.list({ prefix: 'page:' });
    return json([...rows].map(([k, v]) => ({ title: k.slice(5), ...v })));
  }

  /** What the watcher is doing: next wake-up, last step, recent log lines. Nothing secret. */
  async status() {
    const alarm = await this.ctx.storage.getAlarm();
    const state = (await this.ctx.storage.get('state')) || {};
    const pages = this.watcher.ready ? [...this.watcher.pages.values()] : [];
    return {
      now: new Date().toISOString(),
      nextStep: alarm == null ? null : new Date(alarm).toISOString(),
      lastStep: (await this.ctx.storage.get('lastStep')) || null,
      pollingSince: state.since || null,
      pages: { tracked: pages.length, rendered: pages.filter((p) => p.parsed).length },
      queue: state.queue?.length || 0,
      log: this.lines,
    };
  }

  /** Pages already rendered elsewhere (scripts/seed.mjs): stored as if rendered here, so they aren't fetched again. */
  async seed(pages) {
    let added = 0;
    for (let i = 0; i < pages.length; i += 64) {
      const batch = {};
      for (const p of pages.slice(i, i + 64)) if (!(await this.ctx.storage.get(`page:${p.title}`))) { batch[`page:${p.title}`] = { revid: p.revid, at: p.at, parsed: p.parsed, brackets: p.brackets }; added++; }
      if (Object.keys(batch).length) await this.ctx.storage.put(batch);
    }
    this.#fresh(); // the next step reads the store again
    return { added, of: pages.length };
  }

  async alarm() {
    // WATCH off: stop here (no next alarm). Liquipedia answers 429 to Cloudflare's shared addresses, so the watcher
    // runs on a machine with its own IP (scripts/watch.mjs) and publishes to this Worker.
    if (this.env.WATCH !== 'on') return this.#note('WATCH is off: watcher stopped');
    let wait = 60e3;
    const started = new Date().toISOString();
    await this.ctx.storage.put('lastStep', { started, did: null });
    try {
      const r = await this.watcher.step();
      wait = r.wait;
      await this.ctx.storage.put('lastStep', { started, finished: new Date().toISOString(), did: r.did });
      for (const { season, data } of await this.watcher.changed()) {
        await this.env.HUB.get(this.env.HUB.idFromName('hub')).add(season);
        const v = await this.env.SEASON.get(this.env.SEASON.idFromName(season)).publish(data);
        await this.#note(`season ${season} now v${v}`);
      }
    } catch (e) {
      // Liquipedia refusing us (403): back off for a while rather than retrying every minute (repeated blocks can
      // become permanent, per its API terms)
      wait = e.status === 403 ? 15 * 6e4 : 6e4;
      await this.#note(`watcher error: ${e.message}; next try in ${wait / 6e4} min`);
      await this.ctx.storage.put('lastStep', { started, finished: new Date().toISOString(), error: e.message });
    }
    // at most a minute between steps (a poll is due every minute), except the back-off after a block
    await this.ctx.storage.setAlarm(Date.now() + Math.max(1e3, wait >= 15 * 6e4 ? wait : Math.min(60e3, wait)));
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const [, api, kind, file] = url.pathname.split('/');
    if (api !== 'api') return env.ASSETS.fetch(req);
    const season = seasonOf(String(file || '').replace(/\.json$/, ''));
    const room = season && env.SEASON.get(env.SEASON.idFromName(season));
    if (kind === 'status' && req.method === 'GET') return json(await env.WATCHER.get(env.WATCHER.idFromName('watcher')).status());
    if (kind === 'data' && file === 'index.json' && req.method === 'GET') return edgeCached(req, async () => { const idx = await env.HUB.get(env.HUB.idFromName('hub')).index(); return idx.seasons.length ? json(idx) : null; });
    if (kind === 'data' && room && req.method === 'GET') return edgeCached(req, async () => { const r = await room.fetch(new Request(req.url)); return r.status === 200 ? r : null; });
    if (['rosters', 'matches'].includes(kind) && room && req.method === 'GET') return edgeCached(req, async () => { const r = await room.fetch(new Request(req.url)); return r.status === 200 ? r : null; });
    if (kind === 'data' && room && req.method === 'HEAD') return room.fetch(req);
    if (kind === 'live' && room) return room.fetch(req);
    if (kind === 'admin' && file === 'pages' && req.method === 'GET') {
      if (!env.PUBLISH_TOKEN || req.headers.get('authorization') !== `Bearer ${env.PUBLISH_TOKEN}`) return json({ error: 'not allowed' }, { status: 401 });
      return env.WATCHER.get(env.WATCHER.idFromName('watcher')).fetch(req);
    }
    if (kind === 'admin' && file === 'seed' && req.method === 'POST') {
      if (!env.PUBLISH_TOKEN || req.headers.get('authorization') !== `Bearer ${env.PUBLISH_TOKEN}`) return json({ error: 'not allowed' }, { status: 401 });
      const { pages } = await req.json();
      const watcher = env.WATCHER.get(env.WATCHER.idFromName('watcher'));
      const out = await watcher.seed(pages);
      if (env.WATCH === 'on') await watcher.start(); // don't wait for the next cron tick
      return json(out);
    }
    if (kind === 'publish' && room && req.method === 'POST') {
      if (!env.PUBLISH_TOKEN || req.headers.get('authorization') !== `Bearer ${env.PUBLISH_TOKEN}`) return json({ error: 'not allowed' }, { status: 401 });
      const data = await req.json();
      await env.HUB.get(env.HUB.idFromName('hub')).add(season);
      return json({ version: await room.publish(data) });
    }
    return json({ error: 'not found' }, { status: 404 });
  },
  // every 15 minutes: make sure the watcher's alarm is running (it reschedules itself; this only restarts it if it stopped)
  async scheduled(_, env) {
    if (env.WATCH === 'on') await env.WATCHER.get(env.WATCHER.idFromName('watcher')).start();
  },
};
