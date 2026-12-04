// site/data/index.json (which seasons exist) and the newest season stamped into index.html for its early fetch.
import fs from 'node:fs';

export function writeSiteIndex(now = Date.now()) {
  const all = fs.readdirSync('site/data').filter((f) => /^\d{4}\.json$/.test(f)).map((f) => Number(f.slice(0, 4))).sort();
  fs.writeFileSync('site/data/index.json', JSON.stringify({ seasons: all, generated: new Date(now).toISOString() }));
  const html = fs.readFileSync('site/index.html', 'utf8');
  const stamped = html.replace(/data-latest="\d*"/, `data-latest="${Math.max(...all)}"`);
  if (stamped !== html) fs.writeFileSync('site/index.html', stamped);
}
