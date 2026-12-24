import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, sh } from '../test-support/harness.js';

// Her test kendi geçici klasöründe çalışır; aynı anda koşabilirler.
describe('akış', { concurrency: 3 }, () => {
test('review 3 turda geçmezse kart durur, sıradaki kart temiz alanda çalışır, etiket kalkınca devam eder', async (t) => {
  let reject = true;
  const w = setup(t, { ai: { review: (card) => (card === 'TRL-1' && reject ? { approved: false, summary: 'x', issues: ['hata'] } : undefined) } });
  w.add(1); w.add(2);
  await w.run();
  assert.deepEqual(w.where(), { c1: 'doing', c2: 'test' });
  assert.equal(w.cards[0].labels[0].name, 'blocked');
  assert.deepEqual(sh(w.bare, 'ls-tree', '--name-only', 'daily/2026-12-24').split('\n'), ['TRL-2.txt', 'app.txt']);
  reject = false; w.cards[0].labels = [];
  await w.run('2026-12-24T11:00:00');
  assert.equal(w.where().c1, 'test');
});

test('onay modunda MR bekler, bu sırada geliştirme durur, merge edilince Release', async (t) => {
  const w = setup(t, { merge: { mode: 'approval' } }); w.add(1); await w.run();
  await w.run('2026-12-24T23:30:00');
  assert.equal(w.where().c1, 'test');
  w.add(2);
  await w.run('2026-12-25T09:30:00');
  assert.equal(w.where().c2, 'analyze');
  w.mergeNow(sh(w.bare, 'rev-parse', 'daily/2026-12-24')); w.mrState = 'merged';
  await w.run('2026-12-25T10:00:00');
  assert.deepEqual(w.where(), { c1: 'release', c2: 'test' });
  assert.deepEqual(w.branches(), ['daily/2026-12-25', 'master']);
});

test('Todo\'dan geçmemiş karta dokunulmaz', async (t) => {
  const w = setup(t); w.add(1, 'doing'); w.add(2, 'fix'); await w.run();
  assert.deepEqual(w.where(), { c1: 'doing', c2: 'fix' });
  assert.equal(w.calls.length, 0);
});
});
