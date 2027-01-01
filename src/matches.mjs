// Single matches: when they start, whether they are over, and how each player did. Times and results come with the event pages;
// players' numbers from the match's own page (Match:ID_...), or, where there is none (China), from the event page's wikitext.
import { parse } from 'node-html-parser';

const text = (el) => (el ? el.text.replace(/\s+/g, ' ').trim() : ''), num = (s) => (/\d/.test(s || '') ? Number(String(s).replace(/[^\d.]/g, '')) : null);
const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s*\(page does not exist\)$/, '');
const H = 36e5, DAY = 24 * H;
export const AHEAD = 7 * DAY, KEPT = 3 * DAY, GIVE_UP = 3 * H; // no numbers this long after a match was seen to be over: there won't be any

/** From a match's element on an event page: { id, at, teams, over, score, page } or null. `teams` as the caller reads them. page: it has a page of its own. */
export function matchOf(el, teams) {
  const timer = el.querySelector('.timer-object'), at = Number(timer?.getAttribute('data-timestamp')) * 1000, link = el.querySelectorAll('a').map((a) => decode(a.getAttribute('href'))).find((h) => /Match:ID[_ ]/.test(h));
  const id = link?.match(/Match:ID[_ ]([A-Za-z0-9]+[_ ][A-Za-z0-9-]+)/)?.[1].replace(' ', '_');
  if (!id || !at || !/\d:\d\d/.test(text(timer)) || teams.length !== 2 || !teams.every(Boolean)) return null; // a day without an hour is no start to wait for
  const score = el.querySelector('.match-info-header-scoreholder-upper')?.querySelectorAll('.match-info-header-scoreholder-score').map(text) || [];
  return { id, at, teams, over: timer.getAttribute('data-finished') === 'finished', score: score.length === 2 ? score : null, page: !/redlink=1/.test(link) };
}

/** The players on a match page, over the whole match: [{ id, name, side: 0 | 1, kills, deaths, acs, agents }], and for how many maps it has numbers. */
export function readMatchPage(html) {
  const all = parse(html).querySelectorAll('.match-bm-players-wrapper'), players = [];
  all[0]?.querySelectorAll('.match-bm-players-team').forEach((team, side) => {
    for (const el of team.querySelectorAll('.match-bm-players-player')) {
      const a = el.querySelector('.match-bm-players-player-name')?.querySelectorAll('a').find((x) => text(x)); if (!a) continue;
      const stat = Object.fromEntries(el.querySelectorAll('.match-bm-players-player-stat').map((s) => [text(s.querySelector('.match-bm-players-player-stat-title')), text(s.querySelector('.match-bm-players-player-stat-data'))]));
      const [kills, deaths] = (stat.KDA || '').split('/').map(num), acs = num(stat.ACS);
      if (kills == null || deaths == null || acs == null) continue;
      players.push({ id: decode(a.getAttribute('title')) || text(a), name: text(a), side, kills, deaths, acs, agents: el.querySelectorAll('.brkts-champion-icon a').map((x) => decode(x.getAttribute('title'))).filter(Boolean) });
    }
  });
  return { maps: all.length > 1 ? all.length - 1 : all.length && players.length ? 1 : 0, players };
}

/** The same from an event page's wikitext, where a match `id` is written out as {{Match}} with {{PSI}} for each player and map. */
export function readInline(wikitext, id) {
  const [, group, n] = /^([A-Za-z0-9]+)_(.+)$/.exec(id) || [], none = { maps: 0, players: [] }; if (!group) return none;
  const start = String(wikitext).search(new RegExp(`\\{\\{[^{}\\n]*\\|\\s*id=${group}\\b`)); if (start < 0) return none;
  const key = /^\d+$/.test(n) ? `M${Number(n)}` : n.replace(/R0*(\d+)-M0*(\w+)/, 'R$1M$2'), part = wikitext.slice(start), from = part.search(new RegExp(`\\|\\s*${key}\\s*=\\s*\\{\\{Match\\b`)); if (from < 0) return none;
  const rest = part.slice(from + 2), end = rest.search(/\n\s*\|\s*(R\d+M\w+|M\d+)\s*=\s*\{\{Match\b|\{\{(Matchlist|Bracket)\b/), body = end < 0 ? rest : rest.slice(0, end), by = new Map(), maps = new Set(); let map = 0;
  for (const m of body.matchAll(/\|\s*map(\d+)\s*=|\|\s*t([12])p\d\s*=\s*\{\{PSI\|([^{}]*)\}\}/g)) {
    if (m[1]) { map = m[1]; continue; }
    const f = Object.fromEntries(m[3].split('|').map((x) => x.split('=').map((y) => y.trim()))), who = f.link || f.player, [kills, deaths, acs] = [f.kills, f.deaths, f.acs].map(num);
    if (!who || kills == null || deaths == null || acs == null) continue;
    maps.add(map); const k = `${m[2]}|${who}`; if (!by.has(k)) by.set(k, { id: who, name: f.player, side: Number(m[2]) - 1, kills: 0, deaths: 0, acs: 0, agents: [], n: 0 });
    const p = by.get(k); p.kills += kills; p.deaths += deaths; p.acs += acs; p.n++; if (f.agent && !p.agents.includes(f.agent)) p.agents.push(f.agent);
  }
  return { maps: maps.size, players: [...by.values()].map(({ n: played, ...p }) => ({ ...p, acs: Math.round(p.acs / played) })) };
}

/** Maps played, from a score like ['2', '0']; null for a walkover or no score. */
export const played = (score) => (score?.every((s) => /^\d+$/.test(s)) && Number(score[0]) + Number(score[1]) ? Number(score[0]) + Number(score[1]) : null);
/** Won without playing: 'W' and 'FF' where the numbers would be. */
export const walkover = (score) => Boolean(score?.some((s) => /^[A-Za-z]/.test(s)));

/** What goes out for one match. `known`: { players } read, or { none: true } once there is nothing to wait for. */
export function shown({ id, at, teams, over, score }, known) {
  const won = (side) => (played(score) && score[0] !== score[1] ? Number(score[side]) > Number(score[1 - side]) : null);
  return { id, at, teams, over, ...(over && score && { score }), ...(over && known?.players && { players: known.players.map(({ side, ...p }) => ({ ...p, team: teams[side], won: won(side) })) }), ...(over && known?.none && { none: true }) };
}
export function matchesReply(data) { return data ? { season: data.season, generated: data.generated, attribution: data.attribution, matches: data.matches || [] } : null; }
