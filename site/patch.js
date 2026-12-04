// Season data changes as patches: which events changed (whole event objects), plus the season-level fields.
// Shared by the live server (computes patches), the page (applies them) and the tests. Pure, no I/O.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The difference between two snapshots of a season. Null when nothing but `generated` changed.
 * { events: { id: event | null }, order: [ids] (only when the event order changed), top: { field: value } }
 */
export function diffSeason(prev, next) {
  const was = new Map((prev?.events || []).map((e) => [e.id, e]));
  const events = {};
  for (const e of next.events) if (!was.has(e.id) || !same(was.get(e.id), e)) events[e.id] = e;
  const ids = new Set(next.events.map((e) => e.id));
  for (const id of was.keys()) if (!ids.has(id)) events[id] = null;
  const order = next.events.map((e) => e.id);
  const prevOrder = (prev?.events || []).map((e) => e.id);
  const top = {};
  for (const k of Object.keys(next)) if (k !== 'events' && k !== 'generated' && !same(prev?.[k], next[k])) top[k] = next[k];
  for (const k of Object.keys(prev || {})) if (!(k in next)) top[k] = undefined;
  const changed = Object.keys(events).length || Object.keys(top).length || !same(order, prevOrder);
  if (!changed) return null;
  return { events, ...(same(order, prevOrder) ? {} : { order }), top: { ...top, generated: next.generated } };
}

/** A snapshot with a patch applied (the input is not modified). */
export function applyPatch(data, patch) {
  const byId = new Map(data.events.map((e) => [e.id, e]));
  for (const [id, e] of Object.entries(patch.events)) (e === null ? byId.delete(id) : byId.set(id, e));
  const order = patch.order || data.events.map((e) => e.id).filter((id) => byId.has(id));
  for (const id of byId.keys()) if (!order.includes(id)) order.push(id); // new events without an order: at the end
  const out = { ...data, events: order.filter((id) => byId.has(id)).map((id) => byId.get(id)) };
  for (const [k, v] of Object.entries(patch.top)) { if (v === undefined) delete out[k]; else out[k] = v; }
  return out;
}
