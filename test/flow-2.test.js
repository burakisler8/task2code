import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, sh } from '../test-support/harness.js';

// Her test kendi geçici klasöründe çalışır; aynı anda koşabilirler.
describe('akış', { concurrency: 3 }, () => {
test('soru sorulur, cevap gelene kadar diğer kart ilerler, cevapla devam edilir', async (t) => {
  let seen;
  const w = setup(t, { ai: { analyze: (card, { prompt }) => {
    if (card !== 'TRL-1') return undefined;
    if (prompt.includes('A olsun')) { seen = prompt; return { analysis_md: '# karar: A', questions: [] }; }
    return { analysis_md: '# analiz', questions: [{ question: 'Hangisi?', options: ['A', 'B'], recommendation: 'A' }] };
  } } });
  w.add(1); w.add(2);
  await w.run();
  assert.deepEqual(w.where(), { c1: 'analyze', c2: 'test' });
  assert.match(w.comments.c1[0].text, /^@qa1 [\s\S]*Hangisi\?/);
  const calls = w.calls.length;
  await w.run('2026-12-24T10:05:00');
  assert.equal(w.calls.length, calls, 'cevap yokken Claude çağrılmamalı');
  w.comments.c1.push({ bot: false, author: 'QA', text: 'A olsun', date: '2026-12-24T11:00:00.000Z' });
  await w.run('2026-12-24T14:10:00');
  assert.equal(w.where().c1, 'test');
  assert.match(seen, /onceki_analiz/);
  assert.match(fs.readFileSync(path.join(w.root, 'p/cards/TRL-1/TRL-1.md'), 'utf8'), /karar: A/);
});

test('merge öncesi test kırmızıysa master değişmez ve haber verilir', async (t) => {
  const w = setup(t); w.add(1); await w.run();
  const before = sh(w.bare, 'rev-parse', 'daily/2026-12-24');
  w.testResults = [{ code: 1, stdout: 'KIRMIZI', stderr: '' }];
  await w.run('2026-12-24T23:30:00');
  assert.deepEqual(w.master(), ['app.txt']);
  assert.equal(w.where().c1, 'test');
  assert.match(w.comments.c1.at(-1).text, /@qa1[\s\S]*KIRMIZI/);
  assert.equal(sh(w.bare, 'rev-parse', 'daily/2026-12-24'), before);
  await w.run('2026-12-25T23:30:00');
  assert.equal(w.where().c1, 'release');
});

test('gizli anahtar commit edilmez', async (t) => {
  const w = setup(t, { ai: { develop: (c, { repo }) => { fs.writeFileSync(path.join(repo, 'a.js'), 'k="glpat-abcdefghij1234567890"\n'); return { status: 'done', commit_title: 'a', summary: '', questions: [] }; } } });
  w.add(1); await w.run();
  assert.equal(w.cards[0].labels[0].name, 'blocked');
  assert.equal(sh(w.bare, 'log', '--oneline', 'daily/2026-12-24').split('\n').length, 1);
});
});
