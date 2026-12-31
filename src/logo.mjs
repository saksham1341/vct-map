// A team's two colours, read from its logo. Only the colours are kept, never the picture.
import { inflateSync } from 'node:zlib';

const LIMIT = 4e6; // pixels
const DARK = '#2B2829', LIGHT = '#ECE8E1', BLACK = '#0B0B0D', WHITE = '#FFFFFF';

/** Calls each(r, g, b, a) for every pixel of a PNG. Throws on anything else, and on interlaced files. */
function pixels(file, each) {
  if (file.length > 2e6) throw new Error('too big');
  const b = Buffer.from(file);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let head, palette, clear; const parts = [];
  for (let i = 8; i + 8 <= b.length;) {
    const n = b.readUInt32BE(i), type = b.toString('latin1', i + 4, i + 8), data = b.subarray(i + 8, i + 8 + n);
    if (data.length < n) throw new Error('cut short');
    if (type === 'IHDR') head = data; else if (type === 'PLTE') palette = data; else if (type === 'tRNS') clear = data; else if (type === 'IDAT') parts.push(data); else if (type === 'IEND') break;
    i += 12 + n;
  }
  const w = head.readUInt32BE(0), h = head.readUInt32BE(4), depth = head[8], kind = head[9], per = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind];
  if (!per || ![1, 2, 4, 8, 16].includes(depth) || head[12] || !w || !h || w * h > LIMIT || (kind === 3 && !palette)) throw new Error('unsupported');
  const row = Math.ceil((w * per * depth) / 8), back = Math.max(1, (per * depth) >> 3), raw = inflateSync(Buffer.concat(parts), { maxOutputLength: h * (row + 1) + 64 });
  if (raw.length < h * (row + 1)) throw new Error('cut short');
  let up = new Uint8Array(row);
  for (let y = 0; y < h; y++) {
    const at = y * (row + 1), filter = raw[at], line = raw.subarray(at + 1, at + 1 + row);
    for (let i = 0; i < row; i++) { // undo the row's filter
      const a = i >= back ? line[i - back] : 0, o = up[i], c = i >= back ? up[i - back] : 0;
      if (filter === 1) line[i] += a; else if (filter === 2) line[i] += o; else if (filter === 3) line[i] += (a + o) >> 1;
      else if (filter === 4) { const p = a + o - c, x = Math.abs(p - a), z = Math.abs(p - o), q = Math.abs(p - c); line[i] += x <= z && x <= q ? a : z <= q ? o : c; }
    }
    up = line;
    const value = (i) => (depth === 8 ? line[i] : depth === 16 ? line[i * 2] : (line[(i * depth) >> 3] >> (8 - depth - ((i * depth) & 7))) & ((1 << depth) - 1));
    const full = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
    for (let x = 0; x < w; x++) {
      const i = x * per;
      if (kind === 3) { const p = value(i); if (p * 3 + 2 >= palette.length) throw new Error('no such colour'); each(palette[p * 3], palette[p * 3 + 1], palette[p * 3 + 2], clear?.[p] ?? 255); }
      else if (per < 3) { const v = value(i) * full; each(v, v, v, per === 2 ? value(i + 1) : 255); }
      else each(value(i), value(i + 1), value(i + 2), per === 4 ? value(i + 3) : 255);
    }
  }
}

const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])) > 110;

/** [main, second], or null for a file no colours can be read from. `name` decides whether a black logo gets a dark or a light card. */
export function logoColours(file, name) {
  const groups = new Map(); let n = 0, dark = 0, light = 0;
  try {
    pixels(file, (r, g, b, a) => {
      if (a < 230) return;
      n++;
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
      if (hi - lo < 45) { if (hi < 110) dark++; else if (hi > 200) light++; return; }
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5), e = groups.get(key) || [0, 0, 0, 0];
      e[0]++; e[1] += r; e[2] += g; e[3] += b; groups.set(key, e);
    });
  } catch { return null; }
  if (!n) return null;
  const top = [...groups.values()].sort((a, b) => b[0] - a[0]).map((e) => ({ c: e.slice(1).map((v) => v / e[0]), share: e[0] / n }));
  const main = top[0]?.share >= 0.08 ? top[0] : null, second = main && top.find((x) => x.share >= 0.06 && apart(x.c, main.c));
  if (main && second && Math.max(...main.c) < 96) return [hex(second.c), hex(main.c)];
  if (main) return [hex(main.c), second ? hex(second.c) : dark > light ? BLACK : LIGHT];
  const trim = top[0]?.share >= 0.02 ? hex(top[0].c) : null;
  const asDark = trim ? dark >= light : [...name].reduce((s, c) => s + c.codePointAt(0), 0) % 2 === 0;
  return asDark ? [DARK, trim || WHITE] : [LIGHT, trim || BLACK];
}
