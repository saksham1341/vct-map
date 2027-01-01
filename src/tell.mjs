/** Tells another site (`url`, POSTed to) when what it needs of a season (rosters and matches) is other than the last it was told of. tell(season, what): true once told. */
export function teller(url, { fetchFn = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} } = {}) {
  const told = new Map();
  return async (season, what) => {
    const now = JSON.stringify(what || null);
    if (!url || !what || told.get(season) === now) return false;
    told.set(season, now);
    for (let i = 0; i < 3; i++) {
      const r = await fetchFn(url, { method: 'POST', signal: AbortSignal.timeout(20_000) }).catch((e) => ({ status: e.message }));
      if (r.ok) { log('told the market of a change'); return true; }
      if (i < 2) await wait(21_000); else log(`couldn't tell the market of a change (${r.status}); it looks by itself every 15 minutes`);
    }
    return false;
  };
}
