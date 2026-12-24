import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, sh } from '../test-support/harness.js';

// Her test kendi geçici klasöründe çalışır; aynı anda koşabilirler.
describe('akış', { concurrency: 3 }, () => {
test('iki kart sırayla Test\'e gelir, gece merge edilip Release\'e geçer', async (t) => {
  const w = setup(t); w.add(1); w.add(2); w.add(3, 'backlog');
  await w.run();
  assert.deepEqual(w.where(), { c1: 'test', c2: 'test', c3: 'backlog' });
  assert.equal(w.maxDoing, 1);
  assert.deepEqual(w.calls, ['analyze TRL-1', 'analyze TRL-2', 'develop TRL-1', 'review TRL-1', 'develop TRL-2', 'review TRL-2']);
  assert.deepEqual(w.branches(), ['daily/2026-12-24', 'master']);
  assert.deepEqual(w.master(), ['app.txt']);
  const log = sh(w.bare, 'log', '--format=%B', 'daily/2026-12-24');
  assert.match(log, /^\[TRL-1\] TRL-1 eklendi$/m);
  assert.doesNotMatch(log, /claude|anthropic|co-authored/i);

  await w.run('2026-12-24T23:30:00');
  assert.deepEqual(w.where(), { c1: 'release', c2: 'release', c3: 'backlog' });
  assert.deepEqual(w.master(), ['TRL-1.txt', 'TRL-2.txt', 'app.txt']);
  assert.deepEqual(w.branches(), ['master']);
  assert.match(w.mrOptions.description, /TRL-1[\s\S]*TRL-2/);
});

test('hazır olmayan kart merge dışında kalır, işi ertesi gün geri gelir', async (t) => {
  let day2;
  const w = setup(t, { ai: { develop: (card, { prompt, repo }) => {
    if (card === 'TRL-1' && w.now.getDate() === 25) { day2 = { prompt, had: fs.existsSync(path.join(repo, 'TRL-1.txt')) }; fs.writeFileSync(path.join(repo, 'ek.txt'), 'x'); return { status: 'done', commit_title: 'tamam', summary: 's', questions: [] }; }
    if (card === 'TRL-1' && prompt.includes('duzeltilecekler')) return { kind: 'error', cost: 0, message: 'çöktü' };
    return undefined;
  } } });
  w.testResults = [{ code: 1, stdout: 'FAIL xyz', stderr: '' }]; // TRL-1'in ilk testi
  w.add(1); await w.run();
  assert.equal(w.where().c1, 'doing');
  w.cards[0].labels = [{ name: 'blocked' }]; // insan şimdilik durdurdu
  w.add(2); w.cards[1].idList = 'todo';
  await w.run('2026-12-25T09:00:00').catch(() => {});
  w.now = new Date('2026-12-25T10:00:00');
  assert.equal(w.where().c2, 'test');
  await w.run('2026-12-25T23:31:00');
  assert.deepEqual(w.where(), { c1: 'doing', c2: 'release' });
  assert.deepEqual(w.master(), ['TRL-2.txt', 'app.txt']);
  w.cards[0].labels = [];
  w.now = new Date('2026-12-25T23:40:00'); await w.run();
  assert.equal(day2, undefined, '22:30 sonrası geliştirme başlamamalı');
  w.now = new Date(2026, 11, 25, 0, 5); // gün 25 kabul edilsin diye sahte develop dalı
  await w.run();
  assert.equal(day2.had, true, 'raftaki iş geri gelmeli');
  assert.match(day2.prompt, /git diff HEAD/);
  assert.equal(w.where().c1, 'test');
});

test('günlük branch elle merge edilmişse kartlar Release\'e geçer', async (t) => {
  const w = setup(t); w.add(1); await w.run();
  w.mergeNow(sh(w.bare, 'rev-parse', 'daily/2026-12-24')); sh(w.bare, 'branch', '-D', 'daily/2026-12-24');
  w.add(2);
  await w.run('2026-12-25T09:30:00');
  assert.deepEqual(w.where(), { c1: 'release', c2: 'test' });
});
});
