/** Sağlayıcı testleri: gerçek servise gitmez; sahte fetch ve sahte komut çalıştırıcı kullanır. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/util.js';
import { normalize } from '../src/config.js';
import { Jira, adfText, toAdf } from '../src/trackers/jira.js';
import { Linear } from '../src/trackers/linear.js';
import { Trello } from '../src/trackers/trello.js';
import { GitHub, ciState } from '../src/hosts/github.js';
import { Bitbucket } from '../src/hosts/bitbucket.js';
import { extractJson, finish, strictSchema, validateResult, SCHEMAS } from '../src/ai/common.js';
import { parseEvents } from '../src/ai/codex.js';
import { parseOutput } from '../src/ai/gemini.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** Gelen istekleri kaydeden, cevapları sırayla veren sahte fetch. */
function fakeFetch(...answers) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : undefined, headers: opts.headers });
    const a = answers.shift();
    return typeof a === 'function' ? a(url, opts) : json(a ?? {});
  };
  return { fetchImpl, calls };
}

test('config: takip sistemi ve git sunucusu adresten tanınır, eski board yazımı çalışır', () => {
  const common = { commands: { test: 't' } };
  const c = normalize({ projects: [
    { id: 'a', board: 'https://trello.com/b/AAAA1111/x', repo: 'https://gitlab.sirket.com/g/r.git', ...common },
    { id: 'b', tracker: { type: 'jira', site: 'https://s.atlassian.net', project: 'PROJ' }, repo: 'git@github.com:o/r.git', ...common },
    { id: 'c', tracker: { type: 'linear', team: 'eng' }, repo: 'https://bitbucket.org/w/r.git', ...common },
  ] });
  assert.deepEqual(c.projects.map((p) => [p.trackerConfig.type, p.repoInfo.type]), [['trello', 'gitlab'], ['jira', 'github'], ['linear', 'bitbucket']]);
});

test('config: tanınmayan sunucu, takip sistemi ve sağlayıcı açıkça reddedilir', () => {
  const p = { id: 'a', board: 'https://trello.com/b/AAAA1111/x', repo: 'https://git.sirket.com/g/r.git', commands: { test: 't' } };
  assert.throws(() => normalize({ projects: [p] }), /gitHost/);
  assert.doesNotThrow(() => normalize({ projects: [{ ...p, gitHost: 'gitlab' }] }));
  assert.throws(() => normalize({ projects: [{ ...p, gitHost: 'gitlab', tracker: { type: 'asana' } }] }), /asana/);
  assert.throws(() => normalize({ projects: [{ ...p, gitHost: 'gitlab', tracker: { type: 'jira', site: 'x', project: 'p' } }] }), /site/);
  assert.throws(() => normalize({ projects: [{ ...p, gitHost: 'gitlab', ai: { review: { provider: 'gpt' } } }] }), /ai.review.provider/);
  // Jira kartın kendi anahtarını getirir; ticketPrefix zorunlu değildir.
  assert.doesNotThrow(() => normalize({ projects: [{ ...p, gitHost: 'gitlab', ticketPrefix: 'kucuk', tracker: { type: 'jira', site: 'https://s.atlassian.net', project: 'P' } }] }));
});

test('config: her aşama ayrı sağlayıcıya verilebilir; sağlayıcı değişince eski model taşınmaz', () => {
  const p = { id: 'a', board: 'https://trello.com/b/AAAA1111/x', repo: 'https://gitlab.sirket.com/g/r.git', commands: { test: 't' } };
  const { ai } = normalize({ projects: [{ ...p, ai: { review: { provider: 'codex' }, develop: { model: 'haiku' } } }] }).projects[0];
  assert.deepEqual(ai.review, { provider: 'codex' });
  assert.deepEqual([ai.develop.provider, ai.develop.model, ai.develop.budgetUsd], ['claude', 'haiku', 6]);
  assert.deepEqual([ai.analyze.provider, ai.analyze.model], ['claude', 'opus']);
});

test('trello: tek panoya bağlı çalışır, yorumlarda kendi işaretimizi ayıklar', async () => {
  const { fetchImpl, calls } = fakeFetch(
    [{ id: 'l1', name: 'Todo' }],
    [{ date: '2026-01-02', data: { text: '🤖 Otomasyon\n\nsoru' } }, { date: '2026-01-01', data: { text: 'cevap' }, memberCreator: { fullName: 'Ayşe' } }],
  );
  const t = new Trello({ board: 'https://trello.com/b/AAAA1111/x' }, { key: 'k', token: 't', fetchImpl });
  assert.equal((await t.lists())[0].name, 'Todo');
  assert.deepEqual((await t.humanComments('c1')).map((c) => c.text), ['cevap']);
  assert.match(calls[0].url, /boards\/AAAA1111\/lists/);
  assert.ok(!calls[0].url.includes('key=') && !calls[0].url.includes('token='), 'anahtar URL\'ye yazılmaz');
});

test('jira: kartlar ortak biçime çevrilir, taşıma geçiş üzerinden yapılır', async () => {
  const issue = { key: 'PROJ-12', fields: { summary: 'Giriş hatası', description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'detay' }] }] }, status: { id: '3' }, labels: ['blocked'] } };
  const { fetchImpl, calls } = fakeFetch(
    { issues: [issue], isLast: true },
    { transitions: [{ id: '31', to: { id: '5', name: 'Done' } }, { id: '21', to: { id: '4', name: 'Doing' } }] },
    null,
    { transitions: [] },
  );
  const j = new Jira({ site: 'https://s.atlassian.net/', project: 'PROJ' }, { email: 'a@b', token: 'x', fetchImpl });
  const [card] = await j.cards({ skip: ['9'] });
  assert.deepEqual(card, { id: 'PROJ-12', key: 'PROJ-12', idShort: 12, name: 'Giriş hatası', desc: 'detay', url: 'https://s.atlassian.net/browse/PROJ-12', idList: '3', pos: 0, labels: [{ name: 'blocked' }] });
  assert.match(calls[0].body.jql, /status NOT IN \(9\)/);
  assert.match(calls[0].headers.Authorization, /^Basic /);
  await j.move('PROJ-12', '4');
  assert.equal(calls[2].body.transition.id, '21');
  await assert.rejects(() => j.move('PROJ-12', '4'), /geçişe izin vermiyor/);
});

test('jira: yorum ADF olur, kişi anması ve kod bloğu korunur, kendi yorumumuz ayıklanır', async () => {
  const doc = toAdf('Merhaba [~accountid:abc] bak\n\n```\nnpm test\n```');
  assert.deepEqual(doc.content[0].content.map((n) => n.type), ['text', 'mention', 'text']);
  assert.equal(doc.content[1].type, 'codeBlock');
  assert.equal(adfText(doc).trim(), 'Merhaba @kullanıcı bak\n```\nnpm test\n```');
  const { fetchImpl } = fakeFetch({ comments: [
    { created: '2026-01-01T10:00:00.000+0300', author: { displayName: 'Ali' }, body: toAdf('cevap') },
    { created: '2026-01-01T11:00:00.000+0300', author: { displayName: 'Bot' }, body: toAdf('🤖 Otomasyon\n\nsoru') },
  ] });
  const j = new Jira({ site: 'https://s.atlassian.net', project: 'PROJ' }, { email: 'a', token: 'b', fetchImpl });
  const comments = await j.humanComments('PROJ-1');
  assert.deepEqual(comments.map((c) => [c.author, c.text, c.date]), [['Ali', 'cevap', '2026-01-01T07:00:00.000Z']]);
  assert.equal(j.mention('abc'), '[~accountid:abc]');
});

test('linear: kartlar ortak biçime çevrilir, filtre ve taşıma doğru gider', async () => {
  const node = { id: 'uuid-1', identifier: 'ENG-7', number: 7, title: 'Hata', description: null, url: 'https://linear.app/x/issue/ENG-7', state: { id: 's1' }, labels: { nodes: [{ name: 'blocked' }] } };
  const { fetchImpl, calls } = fakeFetch(
    { data: { issues: { pageInfo: { hasNextPage: false }, nodes: [node] } } },
    { data: { issueUpdate: { success: true } } },
    { errors: [{ message: 'yetkisiz' }] },
  );
  const l = new Linear({ team: 'ENG' }, { key: 'lin_api_x', fetchImpl });
  const [card] = await l.cards({ skip: ['s9'] });
  assert.deepEqual([card.id, card.key, card.idShort, card.idList, card.desc, card.labels], ['uuid-1', 'ENG-7', 7, 's1', '', [{ name: 'blocked' }]]);
  assert.deepEqual(calls[0].body.variables.f.state, { id: { nin: ['s9'] } });
  assert.equal(calls[0].headers.Authorization, 'lin_api_x');
  await l.move('uuid-1', 's2');
  assert.deepEqual([calls[1].body.variables.id, calls[1].body.variables.s], ['uuid-1', 's2']);
  await assert.rejects(() => l.comment('uuid-1', 'x'), /yetkisiz/);
});

test('github: PR açılır, kontroller geçince yalnızca test edilen commit merge edilir', async () => {
  const calls = [];
  const answers = [
    [],                                                                    // açık PR yok
    { number: 5, html_url: 'https://github.com/o/r/pull/5' },              // PR açıldı
    { merged: false, state: 'open', head: { sha: 'abc' }, mergeable_state: 'blocked' }, // kontroller henüz yok
    { check_runs: [{ status: 'in_progress' }] }, { state: 'pending', total_count: 0 },
    { merged: false, state: 'open', head: { sha: 'abc' }, mergeable_state: 'clean' },
    { check_runs: [{ status: 'completed', conclusion: 'success' }] }, { state: 'success', total_count: 1 },
    { merged: true },                                                      // PUT merge
    { merged: true },
  ];
  const runImpl = async (_cmd, args) => { calls.push(args); return { code: 0, stdout: JSON.stringify(answers.shift()), stderr: '' }; };
  const gh = new GitHub({ host: 'github.com', path: 'o/r' }, { runImpl, sleep: async () => {} });
  const mr = await gh.openMr({ source: 'daily/1', target: 'main', title: 't', description: 'd' });
  assert.deepEqual(mr, { id: 5, url: 'https://github.com/o/r/pull/5' });
  assert.ok(calls[0].join(' ').includes('head=o%3Adaily%2F1'));
  assert.deepEqual(await gh.mergeWhenReady(5, 'abc', 30), { ok: true });
  const put = calls.find((a) => a.includes('PUT'));
  assert.ok(put.includes('sha=abc') && put.includes('merge_method=merge'));
});

test('github: farklı commit, başarısız kontrol ve çakışma merge edilmez', async () => {
  const run = (answers) => new GitHub({ host: 'github.com', path: 'o/r' }, { runImpl: async () => ({ code: 0, stdout: JSON.stringify(answers.shift()), stderr: '' }), sleep: async () => {} });
  const open = (extra) => ({ merged: false, state: 'open', head: { sha: 'abc' }, mergeable_state: 'clean', ...extra });
  assert.match((await run([open({ head: { sha: 'zzz' } })]).mergeWhenReady(1, 'abc', 1)).reason, /aynı değil/);
  assert.match((await run([open(), { check_runs: [{ status: 'completed', conclusion: 'failure' }] }, { state: 'success' }]).mergeWhenReady(1, 'abc', 1)).reason, /başarısız/);
  assert.match((await run([open({ mergeable_state: 'dirty' }), { check_runs: [] }, {}]).mergeWhenReady(1, 'abc', 1)).reason, /çakışma/);
  assert.equal(ciState([{ status: 'completed', conclusion: 'success' }], { state: 'pending', total_count: 1 }), 'pending');
});

test('bitbucket: PR açılır, pipeline geçince merge edilir', async () => {
  const { fetchImpl, calls } = fakeFetch(
    { values: [] },
    { id: 9, links: { html: { href: 'https://bitbucket.org/w/r/pull-requests/9' } } },
    { state: 'OPEN', source: { commit: { hash: 'abcdef123456' } } },
    { values: [{ state: 'SUCCESSFUL' }] },
    {},
    { state: 'MERGED' },
  );
  const bb = new Bitbucket({ path: 'w/r' }, { user: 'u', token: 't', fetchImpl, sleep: async () => {} });
  assert.deepEqual(await bb.openMr({ source: 's', target: 'main', title: 't', description: 'd' }), { id: 9, url: 'https://bitbucket.org/w/r/pull-requests/9' });
  assert.deepEqual(await bb.mergeWhenReady(9, 'abcdef1234567890', 30), { ok: true });
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.endsWith('/pullrequests/9/merge')));
  const bad = new Bitbucket({ path: 'w/r' }, { user: 'u', token: 't', fetchImpl: fakeFetch({ state: 'OPEN', source: { commit: { hash: 'ffff' } } }).fetchImpl });
  assert.match((await bad.mergeWhenReady(9, 'abcdef', 1)).reason, /aynı değil/);
});

test('AI: JSON cevap çıkarılır ve doğrulanır', () => {
  const good = { approved: true, summary: 's', issues: [] };
  assert.deepEqual(extractJson(JSON.stringify(good)), good);
  assert.deepEqual(extractJson('İşte cevap:\n```json\n' + JSON.stringify(good) + '\n```'), good);
  assert.deepEqual(extractJson('önce metin ' + JSON.stringify(good) + ' sonra'), good);
  assert.equal(extractJson('JSON yok'), null);
  assert.match(validateResult('review', { approved: 'evet', summary: 's', issues: [] }), /true\/false/);
  assert.match(validateResult('develop', { status: 'belki', commit_title: 'a', summary: 'b', questions: [] }), /şunlardan biri/);
  assert.equal(validateResult('review', good), null);
});

test('AI: sonuç ok, limit ve hata olarak sınıflanır', () => {
  const ok = JSON.stringify({ approved: false, summary: 's', issues: ['x'] });
  assert.equal(finish('review', { text: ok }).kind, 'ok');
  assert.equal(finish('review', { text: '', stderr: 'ERROR: usage limit reached, try again later' }).kind, 'limit');
  assert.equal(finish('review', { text: '', stderr: '429 Too Many Requests' }).kind, 'limit');
  assert.equal(finish('review', { text: 'bozuk', stderr: '' }).kind, 'error');
  assert.match(finish('review', { text: '{"approved":1}' }).message, /geçersiz/);
  assert.equal(finish('review', { text: ok, timedOut: true }).message, 'zaman aşımı');
});

test('AI: OpenAI katı şeması her alanı zorunlu yapar', () => {
  const s = strictSchema(SCHEMAS.analyze);
  const q = s.properties.questions.items;
  assert.deepEqual(q.required, ['question', 'options', 'recommendation']);
  assert.equal(q.additionalProperties, false);
  assert.equal(SCHEMAS.analyze.properties.questions.items.additionalProperties, undefined, 'asıl şema bozulmaz');
});

test('codex ve gemini çıktıları ayrıştırılır', () => {
  const events = ['{"type":"thread.started"}', 'çöp satır', '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5}}'].join('\n');
  assert.deepEqual(parseEvents(events), { usage: { input_tokens: 10, output_tokens: 5 }, error: null });
  assert.equal(parseEvents('{"type":"turn.failed","error":{"message":"kota"}}').error, 'kota');
  assert.equal(parseOutput('{"response":"merhaba","stats":{}}').text, 'merhaba');
  assert.equal(parseOutput('düz metin').text, 'düz metin');
});

test('windows: npm ile kurulan .cmd araçlar boşluklu argümanlarla çalışır, tehlikeli argüman reddedilir', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shim-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'araci.cmd'), '@echo off\r\necho [%1] [%2]\r\nmore\r\n');
  const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` };
  const r = await run('araci', ['iki kelime', 'a&b'], { env, input: 'stdin metni' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /\["iki kelime"\] \["a&b"\]/);
  assert.match(r.stdout, /stdin metni/);
  for (const bad of ['x"y', '%PATH%']) assert.match((await run('araci', [bad], { env })).stderr, /güvenle iletilemez/);
});
