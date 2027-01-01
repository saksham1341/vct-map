/** Tells another site (`url`, POSTed to) when a season's rosters are other than the last ones it was told of. tell(season, rosters): true once told. */
export function teller(url, { fetchFn = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} } = {}) {
  const told = new Map();
  return async (season, rosters) => {
    const now = JSON.stringify(rosters || null);
    if (!url || !rosters || told.get(season) === now) return false;
    told.set(season, now);
    for (let i = 0; i < 3; i++) {
      const r = await fetchFn(url, { method: 'POST', signal: AbortSignal.timeout(20_000) }).catch((e) => ({ status: e.message }));
      if (r.ok) { log('told the market that rosters changed'); return true; }
      if (i < 2) await wait(21_000); else log(`couldn't tell the market that rosters changed (${r.status}); it looks by itself every 15 minutes`);
    }
    return false;
  };
}
