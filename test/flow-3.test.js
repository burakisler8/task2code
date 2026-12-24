import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, sh } from '../test-support/harness.js';

// Her test kendi geçici klasöründe çalışır; aynı anda koşabilirler.
describe('akış', { concurrency: 3 }, () => {
test('review reddederse geri döner; review\'un üretim kodu değişikliği geri alınır', async (t) => {
  let n = 0, feedback;
  const w = setup(t, { ai: {
    develop: (card, { prompt, repo }) => { feedback = prompt; fs.appendFileSync(path.join(repo, 'app.txt'), 'yeni\n'); return { status: 'done', commit_title: 'x', summary: 's', questions: [] }; },
    review: (card, { repo }) => {
      fs.writeFileSync(path.join(repo, 'app.txt'), 'bozuk'); fs.writeFileSync(path.join(repo, 'zararli.js'), 'x');
      fs.writeFileSync(path.join(repo, 'app.test.js'), 'test');
      return n++ ? { approved: true, summary: 'ok', issues: [] } : { approved: false, summary: 'eksik', issues: ['app.txt:1 sınır değer'] };
    },
  } });
  w.add(1);
  await w.run();
  assert.equal(w.where().c1, 'test');
  assert.match(feedback, /sınır değer/);
  assert.equal(sh(w.bare, 'show', 'daily/2026-12-24:app.txt'), 'bir\nyeni\nyeni');
  assert.deepEqual(sh(w.bare, 'ls-tree', '--name-only', 'daily/2026-12-24').split('\n'), ['app.test.js', 'app.txt']);
});

test('master ile çakışmada merge yapılmaz', async (t) => {
  const w = setup(t, { ai: { develop: (c, { repo }) => { fs.writeFileSync(path.join(repo, 'app.txt'), 'A\n'); return { status: 'done', commit_title: 'a', summary: '', questions: [] }; } } });
  w.add(1); await w.run();
  fs.writeFileSync(path.join(w.seed, 'app.txt'), 'B\n'); sh(w.seed, 'commit', '-qam', 'insan'); sh(w.seed, 'push', '-q', 'origin', 'master');
  await w.run('2026-12-24T23:30:00');
  assert.equal(w.where().c1, 'test');
  assert.match(w.comments.c1.at(-1).text, /çakışma/);
});

test('kullanım sınırı kartı cezalandırmaz; art arda 3 hata kartı durdurur', async (t) => {
  let kind = 'limit';
  const w = setup(t, { ai: { analyze: () => ({ kind, cost: 0, message: 'm' }) } });
  w.add(1);
  await assert.rejects(w.run(), /kullanım sınırı/);
  assert.equal(w.cards[0].labels.length, 0);
  kind = 'error';
  for (let i = 0; i < 3; i++) await w.run();
  assert.equal(w.cards[0].labels[0].name, 'blocked');
  assert.equal(w.where().c1, 'analyze');
});

test('GitLab merge yetkisi yoksa karta yazılır, ertesi gece yeniden denenir', async (t) => {
  const w = setup(t); w.add(1); await w.run();
  w.mergeError = '403 Forbidden';
  await w.run('2026-12-24T23:30:00');
  assert.equal(w.where().c1, 'test');
  assert.match(w.comments.c1.at(-1).text, /403 Forbidden/);
  w.mergeError = null;
  await w.run('2026-12-25T23:30:00');
  assert.equal(w.where().c1, 'release');
});
});
