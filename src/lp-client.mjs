// Polite Liquipedia MediaWiki API client.
// Liquipedia API rules: identify yourself with a User-Agent, accept gzip,
// at most 1 request / 2 s, and action=parse at most 1 request / 30 s.
// Works in Node 18+ (global fetch). Disk cache is optional (Node only).

import { readSquads, readTags, readFormer } from './html.mjs';

const API = 'https://liquipedia.net/valorant/api.php', FILES = 'https://liquipedia.net/commons/api.php';
const QUERY_GAP_MS = 2100;
const PARSE_GAP_MS = 30500;

export const normTitle = (t) => {
  let s = String(t); try { s = decodeURIComponent(s); } catch { /* a plain '%' in the name */ }
  s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export class LiquipediaClient {
  constructor({ userAgent, cacheDir = null, log = () => {} } = {}) {
    this.ua = userAgent || globalThis.process?.env?.LP_USER_AGENT || 'vct-season-tree/0.1 (non-commercial fan project)';
    this.cacheDir = cacheDir;
    this.log = log;
    this.lastQuery = 0;
    this.lastParse = 0;
    this.requests = { query: 0, parse: 0 };
  }

  async #wait(kind) {
    const now = Date.now();
    const gap = kind === 'parse' ? PARSE_GAP_MS : QUERY_GAP_MS;
    // every request counts towards the 2 s limit; parse additionally waits 30 s since the last parse
    let readyAt = this.lastQuery + QUERY_GAP_MS;
    if (kind === 'parse') readyAt = Math.max(readyAt, this.lastParse + gap);
    if (readyAt > now) await new Promise((r) => setTimeout(r, readyAt - now));
    this.lastQuery = Date.now();
    if (kind === 'parse') this.lastParse = this.lastQuery;
  }

  async #get(params, kind, api = API, tries = 4) {
    const url = api + '?' + new URLSearchParams({ format: 'json', formatversion: '2', ...params });
    for (let attempt = 0; attempt < tries; attempt++) {
      await this.#wait(kind);
      this.requests[kind]++;
      const res = await fetch(url, { headers: { 'User-Agent': this.ua, 'Accept-Encoding': 'gzip' } });
      if (attempt < tries - 1 && (res.status === 429 || res.status >= 500)) {
        const retry = Number(res.headers.get('retry-after')) || 60 * (attempt + 1);
        this.log(`  ${res.status} from Liquipedia, waiting ${retry}s`);
        await new Promise((r) => setTimeout(r, retry * 1000));
        continue;
      }
      if (!res.ok) throw Object.assign(new Error(`Liquipedia ${res.status} for ${url}`), { status: res.status });
      const json = await res.json();
      if (json.error) throw new Error(`Liquipedia API error ${json.error.code}: ${json.error.info}`);
      return json;
    }
    throw new Error(`Liquipedia kept refusing ${url}`);
  }

  /** All page titles with a prefix (main namespace). */
  async listPrefix(prefix) {
    const out = [];
    let cont = {};
    do {
      const j = await this.#get({ action: 'query', list: 'allpages', apprefix: prefix, aplimit: '500', ...cont }, 'query');
      out.push(...j.query.allpages.map((p) => p.title));
      cont = j.continue || null;
    } while (cont);
    return out;
  }

  /** Wikitext + revision info for many pages, 50 per request. Returns Map(title -> page). */
  async wikitext(titles, tries) {
    const out = new Map();
    const list = [...new Set(titles.map(normTitle))];
    for (let i = 0; i < list.length; i += 50) {
      const batch = list.slice(i, i + 50);
      const j = await this.#get({ action: 'query', prop: 'revisions|info', rvprop: 'content|ids|timestamp', rvslots: 'main',
        titles: batch.join('|'), redirects: '1' }, 'query', API, tries);
      const redirect = new Map((j.query.redirects || []).map((r) => [r.to, r.from]));
      for (const p of j.query.pages) {
        const rec = p.missing ? { title: p.title, missing: true }
          : { title: p.title, revid: p.lastrevid, touched: p.touched, text: p.revisions?.[0]?.slots?.main?.content ?? '' };
        out.set(p.title, rec);
        if (redirect.has(p.title)) out.set(redirect.get(p.title), rec);
      }
    }
    return out;
  }

  /** Where the logos of up to 50 teams are: Map(team -> address of a small PNG). Two requests; teams without a page or logo are left out. */
  async teamLogos(teams) {
    const pages = await this.wikitext(teams, 1), file = new Map(), out = new Map();
    for (const t of teams) {
      const text = pages.get(normTitle(t))?.text || '', name = /\{\{\s*Infobox team/i.test(text) && text.match(/\|\s*image\s*=\s*([^\n|}]+)/)?.[1].trim();
      if (name) file.set(t, normTitle(name));
    }
    if (!file.size) return out;
    const j = await this.#get({ action: 'query', prop: 'imageinfo', iiprop: 'url', iiurlwidth: '200', redirects: '1', titles: [...new Set(file.values())].map((f) => `File:${f}`).join('|') }, 'query', FILES, 1);
    const to = new Map((j.query.redirects || []).map((r) => [r.from, r.to])), url = new Map(j.query.pages.map((p) => [p.title, p.imageinfo?.[0]?.thumburl]));
    for (const [t, f] of file) { const u = url.get(to.get(`File:${f}`) ?? `File:${f}`); if (u?.startsWith('https://liquipedia.net/')) out.set(t, u); }
    return out;
  }

  /** The signed squads of up to 25 teams, in the same order, from one render; its `tags` are their official short names (or null). */
  async squads(teams) {
    const text = teams.map((t, i) => `<div id="sq${i}">{{ActiveSquadAuto|team=${t}}}</div><div id="tg${i}">{{TeamShort|${t}}}</div>`).join('');
    const j = await this.#get({ action: 'parse', text, title: 'Sandbox', contentmodel: 'wikitext', prop: 'text', disablelimitreport: '1' }, 'parse', API, 1);
    return Object.assign(readSquads(j.parse.text, teams.length), { tags: readTags(j.parse.text, teams.length) });
  }

  /** Who has left each of these teams, and when, in the same order: [{ <page>: <date> }]. */
  async former(teams) {
    const text = teams.map((t, i) => `<div id="fm${i}">{{FormerSquadAuto|team=${t}}}</div>`).join('');
    const j = await this.#get({ action: 'parse', text, title: 'Sandbox', contentmodel: 'wikitext', prop: 'text', disablelimitreport: '1' }, 'parse', API, 1);
    return readFormer(j.parse.text, teams.length);
  }

  /** Which pages have moved: Map(page -> where it leads). */
  async redirects(titles) {
    const out = new Map(), list = [...new Set(titles.map(normTitle))];
    for (let i = 0; i < list.length; i += 50) for (const r of (await this.#get({ action: 'query', redirects: '1', titles: list.slice(i, i + 50).join('|') }, 'query', API, 1)).query.redirects || []) out.set(r.from, r.to);
    return out;
  }

  /** A picture's bytes; null when it isn't there. */
  async image(url) {
    await this.#wait('query');
    this.requests.query++;
    const res = await fetch(url, { headers: { 'User-Agent': this.ua }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw Object.assign(new Error(`Liquipedia ${res.status} for ${url}`), { status: res.status });
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * Every edit and new page since `since` (ISO time), oldest first: [{ rcid, ns, title, timestamp }]. One request covers
   * up to 500 edits wiki-wide, so polling this is the cheap way to learn what changed. Namespace 130 holds the match
   * pages (Match:ID_<bracket>_R01-M001), where results are entered; 0 is the main namespace (event and stage pages).
   */
  async recentChanges(since, namespaces = [0, 130]) {
    const out = [];
    let cont = {};
    do {
      const j = await this.#get({ action: 'query', list: 'recentchanges', rcprop: 'title|timestamp|ids', rctype: 'edit|new',
        rcnamespace: namespaces.join('|'), rcdir: 'newer', rcstart: since, rclimit: '500', ...cont }, 'query');
      out.push(...j.query.recentchanges.map((c) => ({ rcid: c.rcid, ns: c.ns, title: c.title, timestamp: c.timestamp })));
      cont = j.continue || null;
    } while (cont);
    return out;
  }

  /** Rendered HTML of a page. Cached on disk; re-parsed when the revision changes or the copy is older than maxAgeMs
   *  (match results can land on separate match pages without a new revision of the event page). */
  async html(title, opts = {}) { return (await this.render(title, opts)).html; }

  /** Like html(), with when that render was made: { html, at }. `force` renders again whatever the cache holds. */
  async render(title, { revid = null, maxAgeMs = Infinity, force = false } = {}) {
    const key = cacheKey(title);
    if (this.cacheDir && !force) {
      const hit = await readCache(this.cacheDir, key);
      if (hit && hit.revid === revid && Date.now() - hit.at < maxAgeMs) return { html: hit.html, at: hit.at };
    }
    this.log(`  parse ${title}`);
    const j = await this.#get({ action: 'parse', page: title, prop: 'text', disablelimitreport: '1', disableeditsection: '1' }, 'parse');
    const html = j.parse.text, at = Date.now();
    if (this.cacheDir) await writeCache(this.cacheDir, key, { title, revid, at, html });
    return { html, at };
  }
}

const cacheKey = (t) => normTitle(t).replace(/[^A-Za-z0-9]+/g, '_');
async function readCache(dir, key) {
  const fs = await import('node:fs/promises');
  try { return JSON.parse(await fs.readFile(`${dir}/${key}.json`, 'utf8')); } catch { return null; }
}
async function writeCache(dir, key, val) {
  const fs = await import('node:fs/promises');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(`${dir}/${key}.json`, JSON.stringify(val));
}
