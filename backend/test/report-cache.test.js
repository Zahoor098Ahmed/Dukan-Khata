import assert from 'node:assert/strict';
import test from 'node:test';
import { createReportCache } from '../src/report-cache.js';

test('reports share an in-flight calculation and isolate each shop and month', async () => {
  const cache = createReportCache();
  let calls = 0;
  const load = () => ++calls;
  assert.deepEqual(await Promise.all([cache.get('shop-1', '2026-12', load), cache.get('shop-1', '2026-12', load)]), [1, 1]);
  assert.equal(await cache.get('shop-2', '2026-12', load), 2);
  assert.equal(await cache.get('shop-1', '2026-11', load), 3);
  cache.invalidate('shop-1');
  assert.equal(await cache.get('shop-1', '2026-12', load), 4);
  assert.equal(await cache.get('shop-2', '2026-12', load), 2);
});

test('invalidated and failed calculations cannot replace a newer result', async () => {
  const cache = createReportCache({ maxShops: 1 });
  let finish;
  const pending = cache.get('shop', '2026-12', () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  cache.invalidate('shop');
  assert.equal(await cache.get('shop', '2026-12', () => 'new'), 'new');
  finish('old');
  assert.equal(await pending, 'old');
  assert.equal(await cache.get('shop', '2026-12', () => 'wrong'), 'new');
  await assert.rejects(cache.get('other', '2026-12', () => { throw new Error('unavailable'); }));
  assert.equal(await cache.get('other', '2026-12', () => 'recovered'), 'recovered');
  assert.equal(await cache.get('shop', '2026-12', () => 'evicted'), 'evicted');
});
