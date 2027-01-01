import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teller } from '../src/tell.mjs';
test('the market is told once per change of rosters, asked again when busy, and never stops the watcher', async () => {
  const asked = [], answers = [{ ok: true }, { ok: false, status: 429 }, { ok: true }], tell = teller('u', { wait: async () => {}, fetchFn: async (u, o) => { asked.push(o.method); const a = answers.shift(); if (!a) throw new Error('down'); return a; } });
  assert.equal(await tell('2027', undefined), false); assert.equal(await tell('2027', [1]), true); assert.equal(await tell('2027', [1]), false); assert.equal(asked.length, 1);
  assert.equal(await tell('2027', [2]), true); assert.equal(asked.length, 3); assert.equal(await tell('2027', [3]), false); assert.equal(asked.length, 6);
  assert.equal(await teller('')('2027', [1]), false);
});
