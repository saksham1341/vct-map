// Minimal wikitext template parser + Liquipedia-specific extractors.
import { normTitle } from './lp-client.mjs';

/** Split `s` on `sep` at nesting depth 0 ({{ }}, [[ ]], {| |}). */
function splitTop(s, sep = '|') {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '{{' || two === '[[') { depth++; i++; continue; }
    if ((two === '}}' || two === ']]') && depth > 0) { depth--; i++; continue; }
    if (s[i] === sep && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}

/** Top-level templates in `text`: [{name, named:{}, positional:[], raw}] */
export function templates(text) {
  const out = [];
  let i = 0;
  while ((i = text.indexOf('{{', i)) !== -1) {
    let depth = 0, j = i;
    for (; j < text.length; j++) {
      const two = text.slice(j, j + 2);
      if (two === '{{') { depth++; j++; } else if (two === '}}') { depth--; j++; if (depth === 0) break; }
    }
    if (depth !== 0) break;
    const inner = text.slice(i + 2, j - 1);
    const parts = splitTop(inner);
    const t = { name: parts[0].trim(), named: {}, positional: [], raw: text.slice(i, j + 1) };
    for (const p of parts.slice(1)) {
      const eq = indexOfTopEq(p);
      if (eq === -1) t.positional.push(p.trim());
      else t.named[p.slice(0, eq).trim()] = p.slice(eq + 1).trim();
    }
    out.push(t);
    i = j + 1;
  }
  return out;
}
function indexOfTopEq(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '{{' || two === '[[') { depth++; i++; continue; }
    if (two === '}}' || two === ']]') { depth--; i++; continue; }
    if (s[i] === '=' && depth === 0) return i;
  }
  return -1;
}

/** Every template at any depth, depth-first. */
export function allTemplates(text) {
  const out = [];
  const walk = (t) => {
    for (const x of templates(t)) {
      out.push(x);
      walk(x.raw.slice(2, -2).slice(x.name.length));
    }
  };
  walk(text);
  return out;
}

const lower = (s) => s.toLowerCase();
const find = (text, name) => templates(text).find((t) => lower(t.name) === lower(name));
const stripMarkup = (s) => String(s || '')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/\{\{!\}\}/g, '|')
  .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''?/g, '').trim();
const linkTarget = (s) => {
  const m = String(s || '').match(/\[\[([^|\]#]+)/);
  return m ? normTitle(m[1]) : null;
};

/** Parse "VCT/2027/X{{!}}label" style values into a page title. */
const pageOf = (v) => (v ? normTitle(String(v).split(/\{\{!\}\}|\|/)[0].split('#')[0]) : null);

export function infobox(text) {
  const t = templates(text).find((x) => /^infobox league$/i.test(x.name));
  if (!t) return null;
  const n = t.named;
  return {
    name: stripMarkup(n.name), shortname: stripMarkup(n.shortname), tickername: stripMarkup(n.tickername),
    tier: stripMarkup(n.liquipediatier), tiertype: stripMarkup(n.liquipediatiertype) || null,
    sdate: normDate(n.sdate || n.date), edate: normDate(n.edate || n.date),
    city: stripMarkup(n.city) || null, country: stripMarkup(n.country) || null, venue: stripMarkup(n.venue) || null,
    type: stripMarkup(n.type) || null, teamCount: Number(n.team_number) || null,
    prizepool: n.prizepoolusd || null,
    next: [n.next, n.next2, n.next3].filter(Boolean).map(pageOf),
    previous: [n.previous, n.previous2].filter(Boolean).map(pageOf),
  };
}

/**
 * Prize-pool qualification slots: which placements qualify to which page.
 * Returns { slots:[{from,to,qualifies:[page]}], stagePages:[page], points:boolean }
 */
export function prizePool(text) {
  const t = templates(text).find((x) => /^(team)?prizepool$/i.test(x.name));
  if (!t) return { slots: [], stagePages: [], points: false };
  const q = {};
  for (const [k, v] of Object.entries(t.named)) {
    const m = k.match(/^qualifies(\d+)$/);
    if (m && v) q[m[1]] = pageOf(v);
  }
  const stagePages = Object.entries(t.named).filter(([k, v]) => /^tournament\d+$/.test(k) && v && !v.startsWith('#')).map(([, v]) => pageOf(v));
  let place = 1;
  const slots = [];
  let points = Boolean(t.named.points);
  for (const p of t.positional) {
    const slot = templates(p).find((x) => lower(x.name) === 'slot');
    if (!slot) continue;
    const count = Number(slot.named.count) || 1;
    const qualifies = Object.entries(slot.named)
      .filter(([k, v]) => /^qualified\d+$/.test(k) && /^(true|y|yes|1)$/i.test(v))
      .map(([k]) => q[k.slice('qualified'.length)]).filter(Boolean);
    if (Object.keys(slot.named).some((k) => /^points\d*$/.test(k))) points = points || 'points' in slot.named;
    slots.push({ from: place, to: place + count - 1, qualifies });
    place += count;
  }
  return { slots, stagePages, points };
}

/**
 * Participants and where each came from.
 * [{team|null, players?:[{id,name}], source:{kind:'event',page,place?}|{kind:'invite',text}|{kind:'tbd',text}}]
 */
export function participants(text) {
  const out = [];
  for (const t of allTemplates(text)) {
    const name = lower(t.name);
    if (name === 'teamparticipants') {
      for (const p of t.positional) {
        const o = templates(p).find((x) => /^(team)?opponent$/i.test(x.name));
        if (!o) continue;
        out.push({ team: cleanTeam(o.positional[0] || o.named.template), source: qualificationSource(o.named.qualification), players: roster(o.named.players) });
      }
    } else if (name === 'teamcard') {
      const team = cleanTeam(t.named.team);
      const qual = t.named.qualifier || '';
      const page = linkTarget(qual);
      const place = Number((qual.match(/\(#?(\d+)\)/) || [])[1]) || null;
      out.push({ team, source: page ? { kind: 'event', page, place, text: stripMarkup(qual) } : qual ? { kind: 'invite', text: stripMarkup(qual) } : { kind: 'unknown' } });
    }
  }
  return out;
}
/** A card's playing five: [{ id, name }]. id is the player's page, so shared nicknames differ and renames don't. */
function roster(v) {
  return allTemplates(v || '').filter((t) => lower(t.name) === 'person' && !t.named.type && !t.named.role && !t.named.status)
    .map((t) => { const name = stripMarkup(t.positional[0]); return { id: t.named.link ? normTitle(t.named.link) : name, name }; })
    .filter((p) => p.name && !/^(tbd|tba)$/i.test(p.name));
}
function cleanTeam(v) {
  const s = stripMarkup(v);
  return !s || /^(tbd|tba|)$/i.test(s) ? null : s;
}
function qualificationSource(v) {
  if (!v) return { kind: 'unknown' };
  const t = templates(v).find((x) => lower(x.name) === 'qualification');
  if (!t) return { kind: 'invite', text: stripMarkup(v) };
  const n = t.named;
  const page = n.page ? pageOf(n.page) : null;
  if (/^invite/i.test(n.method || '') ) return { kind: 'invite', text: stripMarkup(n.text) || 'Invited', page };
  if (page) return { kind: 'event', page, place: Number(n.placement) || null, text: stripMarkup(n.text) };
  return { kind: 'tbd', text: stripMarkup(n.text) || 'TBD' };
}

/** Everything we need from a page's wikitext. */
export function readPage(title, text) {
  text = expandPageNames(normTitle(title), text);
  return { title: normTitle(title), infobox: infobox(text), prizePool: prizePool(text), participants: participants(text) };
}

/** Page-name magic words ({{FULLPAGENAME}}, {{PAGENAME}}, {{BASEPAGENAME}}) resolve to the page's own title. */
export function expandPageNames(title, text) {
  const base = title.includes('/') ? title.slice(0, title.lastIndexOf('/')) : title;
  return String(text).replace(/\{\{\s*(FULLPAGENAME|PAGENAME|BASEPAGENAME)\s*\}\}/g, (_, w) => (w === 'BASEPAGENAME' ? base : title));
}

/** Infobox dates as YYYY-MM-DD; unpadded parts are padded, unknown parts (?? / missing) give null. */
export function normDate(v) {
  const m = String(v ?? '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const out = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return Number.isNaN(Date.parse(out + 'T00:00:00Z')) ? null : out;
}
