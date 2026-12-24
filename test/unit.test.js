import test from 'node:test';
import assert from 'node:assert/strict';
import { isDue } from '../src/schedule.js';
import { normalize, parseRepo } from '../src/config.js';
import { cleanTitle, findSecret, isTestFile } from '../src/engine.js';
import { bashRules, parseResult, skillBody } from '../src/ai/claude.js';
import { safeEnv } from '../src/util.js';

const at = (h, m, day = 24) => new Date(2026, 11, day, h, m); // 24 Aralık 2026 Perşembe

test('zamanlama: belirli saat günde bir kez, kaçarsa aynı gün telafi', () => {
  const s = { at: ['09:00'] };
  assert.equal(isDue(s, at(8, 59), at(9, 1, 23)), false);
  assert.equal(isDue(s, at(9, 0), at(9, 1, 23)), true);
  assert.equal(isDue(s, at(14, 0), at(9, 1, 23)), true);
  assert.equal(isDue(s, at(14, 0), at(9, 0)), false);
});

test('zamanlama: aralık, gün ve saat penceresi', () => {
  assert.equal(isDue({ every: '1h' }, at(10, 0), at(9, 30)), false);
  assert.equal(isDue({ every: '1h' }, at(10, 0), at(9, 0)), true);
  assert.equal(isDue({ every: '1h', days: ['sat'] }, at(10, 0), null), false);
  assert.equal(isDue({ every: '1h', between: ['09:00', '18:00'] }, at(20, 0), null), false);
});

const base = { id: 'a', board: 'https://trello.com/b/AAAA1111/x', repo: 'https://gitlab.ornek.com/grup/uygulama.git', commands: { test: 'npm test' } };

test('config: proje kendi ayarıyla genel ayarı ezer', () => {
  const c = normalize({ merge: { at: '23:00', freezeAt: '22:00' }, projects: [{ ...base, merge: { mode: 'approval' }, lists: { todo: 'Yapılacak' } }] });
  assert.deepEqual([c.projects[0].merge.mode, c.projects[0].merge.at, c.projects[0].lists.todo, c.projects[0].lists.fix], ['approval', '23:00', 'Yapılacak', 'Fix']);
  assert.deepEqual(parseRepo('git@gitlab.ornek.com:grup/kurulum.git'), { host: 'gitlab.ornek.com', path: 'grup/kurulum' });
  assert.deepEqual(parseRepo('https://gitlab.ornek.com/grup/kurulum'), { host: 'gitlab.ornek.com', path: 'grup/kurulum' });
  assert.equal(normalize({ projects: [] }).projects.length, 0);
});

test('config: hatalı ayarlar açıkça reddedilir', () => {
  assert.throws(() => normalize({ projects: [{ ...base, commands: {} }] }), /commands.test/);
  assert.throws(() => normalize({ projects: [base, { ...base, id: 'b', repo: 'git@gitlab.h:x/y.git' }] }), /cardLabel/);
  assert.doesNotThrow(() => normalize({ projects: [{ ...base, cardLabel: 'x' }, { ...base, id: 'b', cardLabel: 'y', repo: 'git@gitlab.h:x/y.git' }] }));
  assert.throws(() => normalize({ todoCheck: { at: ['9:00'] }, projects: [base] }), /todoCheck/);
});

test('commit başlığında araç izi ve imza kalmaz', () => {
  assert.equal(cleanTitle('[TRL-1] Girişi düzelt\n\nCo-Authored-By: Claude <x>'), 'Girişi düzelt');
  assert.equal(cleanTitle('Claude Code ile hata düzeltildi'), 'ile hata düzeltildi');
  assert.equal(cleanTitle('Claude', 'Kart'), 'Kart');
});

test('gizli bilgi ve test dosyası tanıma', () => {
  assert.ok(findSecret('+const t="glpat-abcdefghij1234567890"', ['a.js']));
  assert.equal(findSecret('-const t="glpat-abcdefghij1234567890"', ['a.js']), null);
  assert.ok(findSecret('+const k="sk-proj-abcdefghijklmnopqrstuvwxyz0123456789"', ['a.js']));
  assert.ok(findSecret('+const k="sk-ant-api03-abcdefghijklmnopqrstuvwxyz"', ['a.js']));
  // Uzun kebab-case adlar (risk-..., disk-...) anahtar sayılmaz.
  assert.equal(findSecret('+risk-assessment-and-mitigation-plan-for-release-2026', ['a.css']), null);
  assert.equal(findSecret('+.disk-usage-monitoring-dashboard-widget-component {}', ['a.css']), null);
  assert.ok(findSecret('', ['app/.env']));
  assert.equal(findSecret('', ['app/.env.example']), null);
  assert.deepEqual(['src/a.test.js', 'src/test/java/A.java', 'FooTest.kt', 'tests/x.py', 'src/latest.js', 'src/contest/a.js'].map(isTestFile), [true, true, true, true, false, false]);
});

test('claude çıktısı doğru sınıflandırılır', () => {
  const ok = { code: 0, stderr: '', stdout: JSON.stringify({ is_error: false, total_cost_usd: 0.1, structured_output: { a: 1 } }) };
  assert.equal(parseResult(ok).kind, 'ok');
  assert.equal(parseResult({ code: 1, stderr: '', stdout: JSON.stringify({ is_error: true, result: "You've hit your session limit · resets 3pm" }) }).kind, 'limit');
  assert.equal(parseResult({ code: 1, stderr: '', stdout: JSON.stringify({ is_error: true, subtype: 'error_max_budget_usd' }) }).kind, 'budget');
  assert.equal(parseResult({ code: 1, stderr: 'boom', stdout: '' }).kind, 'error');
});

test('izin listesi push ve commit içermez; gizli değişkenler ortamdan çıkar', () => {
  const rules = bashRules(['npm ci && npm test']);
  assert.ok(rules.includes('Bash(npm test)') && rules.includes('Bash(rtk npm test *)'));
  assert.ok(!rules.some((r) => /push|commit/.test(r)));
  process.env.TRELLO_TOKEN = 'x'; process.env.DB_PASSWORD = 'y';
  assert.equal(safeEnv().TRELLO_TOKEN, undefined);
  assert.equal(safeEnv(['DB_PASSWORD']).DB_PASSWORD, 'y');
  delete process.env.TRELLO_TOKEN; delete process.env.DB_PASSWORD;
  for (const s of ['analyze', 'develop', 'review', 'caveman']) assert.ok(skillBody(s).startsWith('#'));
});
