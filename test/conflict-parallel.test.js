import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, sh } from '../test-support/harness.js';
import { normalize } from '../src/config.js';
import { nextActions } from '../src/planner.js';
import { Git } from '../src/git.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const edit = (repo, text) => fs.writeFileSync(path.join(repo, 'app.txt'), text);
const dev = (text) => (card, { repo }) => { edit(repo, text); return { status: 'done', commit_title: `${card} değişti`, summary: `${card} özeti`, questions: [] }; };
const mainCommit = (w, text) => { fs.writeFileSync(path.join(w.seed, 'app.txt'), text); sh(w.seed, 'commit', '-qam', 'insan'); sh(w.seed, 'push', '-q', 'origin', 'master'); };
const base = { board: 'https://trello.com/b/AAAA1111/x', repo: 'git@gitlab.h:g/r.git', commands: { test: 'x' } };

describe('ayarlar', () => {
  test('parallel ve merge.conflicts doğrulanır; resolve ayrı belirtilmezse develop\'u izler', () => {
    assert.throws(() => normalize({ projects: [{ id: 'p', ...base, parallel: 20 }] }), /parallel/);
    assert.throws(() => normalize({ projects: [{ id: 'p', ...base, merge: { conflicts: 'x' } }] }), /conflicts/);
    const p = normalize({ projects: [{ id: 'p', ...base, ai: { develop: { provider: 'codex' } } }] }).projects[0];
    assert.equal(p.ai.resolve.provider, 'codex');
    assert.equal(p.parallel, 1);
    assert.equal(p.merge.conflicts, 'notify');
  });
});

describe('gece merge çakışması', () => {
  const conflictSetup = async (t, resolve, conflicts = 'ai') => {
    const w = setup(t, { extra: { merge: { conflicts } }, ai: { develop: dev('bir\nA satırı\n'), resolve } });
    w.add(1); await w.run();
    mainCommit(w, 'bir\nB satırı\n');
    return w;
  };
  test('AI çözer: işaretsiz içerik, MR açılır ama otomatik merge edilmez, olay ve MR notu yazılır', async (t) => {
    const w = await conflictSetup(t, (c, { repo, prompt }) => {
      assert.match(prompt, /<cakisan_dosyalar>\n- app\.txt/);
      assert.match(prompt, /TRL-1/);
      edit(repo, 'bir\nA satırı\nB satırı\n');
      fs.writeFileSync(path.join(repo, 'zararli.js'), 'x');
      return { resolved: true, summary: 'ikisi birleştirildi' };
    });
    await w.run('2026-12-24T23:30:00');
    assert.equal(w.mrOptions.source.startsWith('daily/'), true);
    assert.match(w.mrOptions.description, /çözüldü[\s\S]*ikisi birleştirildi/);
    assert.match(w.comments.c1.at(-1).text, /AI çözdü/);
    assert.equal(sh(w.bare, 'show', 'master:app.txt'), 'bir\nB satırı');           // master'a dokunulmadı
    const merged = sh(w.bare, 'show', `${w.mrOptions.source}:app.txt`);
    assert.equal(merged, 'bir\nA satırı\nB satırı');
    assert.ok(!sh(w.bare, 'ls-tree', '--name-only', w.mrOptions.source).includes('zararli.js')); // izin dışı dosya silindi
    assert.match(fs.readFileSync(path.join(w.root, 'p', 'olaylar.jsonl'), 'utf8'), /conflict_resolved/);
    assert.equal(w.where().c1, 'test');
  });
  test('AI işaret bırakırsa, çözemediğini söylerse ya da anahtar yazarsa merge yapılmaz ve temiz kalır', async (t) => {
    for (const resolve of [
      (c, { repo }) => { edit(repo, '<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n'); return { resolved: true, summary: 's' }; },
      () => ({ resolved: false, summary: 'iki kural çelişiyor' }),
      (c, { repo }) => { edit(repo, 'bir\nglpat-abcdefghijklmnopqrstuvwx\n'); return { resolved: true, summary: 's' }; },
    ]) {
      const w = await conflictSetup(t, resolve);
      await w.run('2026-12-24T23:30:00');
      assert.equal(w.mrOptions, undefined);
      assert.equal(sh(w.bare, 'show', 'master:app.txt'), 'bir\nB satırı');
      assert.match(w.comments.c1.at(-1).text, /çakışma/i);
      assert.equal(sh(w.repo, 'status', '--porcelain'), '');
      assert.ok(!fs.existsSync(path.join(w.repo, '.git', 'MERGE_HEAD')));
    }
  });
  test('merge.conflicts notify iken AI çağrılmaz', async (t) => {
    const w = await conflictSetup(t, () => { throw new Error('çağrılmamalı'); }, 'notify');
    await w.run('2026-12-24T23:30:00');
    assert.ok(!w.calls.some((c) => c.startsWith('resolve')));
    assert.match(w.comments.c1.at(-1).text, /Çakışan dosyalar: app\.txt/);
  });
});

describe('paralel çalışma', () => {
  test('planner: limit kadar farklı task seçer; tek başına çalışan işler meşgulken beklenir', () => {
    const project = normalize({ projects: [{ id: 'p', ...base }] }).projects[0];
    const card = (id) => ({ id, labels: [] });
    const board = { backlog: [], todo: [], analyze: [], doing: [card('a'), card('b'), card('c')], review: [], fix: [], test: [], release: [] };
    const cards = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { commits: [], status: 'ready' }]));
    const state = { cards, todoQueue: [], pendingMr: null, daily: { branch: 'd' }, lastMergeDate: null };
    const now = new Date('2026-12-24T10:00:00');
    assert.deepEqual(nextActions({ project, state, board, now, limit: 2 }).map((a) => a.card.id), ['a', 'b']);
    assert.deepEqual(nextActions({ project, state, board, now, limit: 3, exclude: new Set(['a']) }).map((a) => a.card.id), ['b', 'c']);
    const late = new Date('2026-12-24T23:40:00');
    assert.deepEqual(nextActions({ project, state, board, now: late, limit: 3, busy: true }), []);
    assert.deepEqual(nextActions({ project, state, board, now: late, limit: 3 }).map((a) => a.type), ['merge']);
  });

  test('3 task aynı anda geliştirilir, hepsi günlük branch\'e girer, gece tek merge ile master\'a geçer', async (t) => {
    let active = 0, peak = 0;
    // Üçü de aynı anda içeri girene kadar bekler; paralel çalışmıyorsa zaman aşımına düşüp başarısız olur.
    const w = setup(t, { extra: { parallel: 3 }, ai: { develop: async (card, { repo }) => {
      peak = Math.max(peak, ++active);
      for (let i = 0; i < 400 && active < 3; i++) await sleep(50);
      peak = Math.max(peak, active);
      fs.writeFileSync(path.join(repo, `${card}.txt`), `${card}\n`); active--;
      return { status: 'done', commit_title: `${card} eklendi`, summary: 's', questions: [] };
    } } });
    w.add(1); w.add(2); w.add(3);
    await w.run();
    assert.equal(peak, 3);
    assert.deepEqual(w.where(), { c1: 'test', c2: 'test', c3: 'test' });
    const daily = w.branches().find((b) => b.startsWith('daily/'));
    assert.deepEqual(sh(w.bare, 'ls-tree', '--name-only', daily).split('\n'), ['TRL-1.txt', 'TRL-2.txt', 'TRL-3.txt', 'app.txt']);
    assert.equal(sh(w.bare, 'log', '--format=%s', daily).split('\n').filter((l) => l.startsWith('[TRL-')).length, 3); // her task kendi commit'i
    await w.run('2026-12-24T23:30:00');
    assert.deepEqual(w.master(), ['TRL-1.txt', 'TRL-2.txt', 'TRL-3.txt', 'app.txt']);
    assert.deepEqual(Object.values(w.where()), ['release', 'release', 'release']);
    assert.ok(!fs.existsSync(path.join(w.root, 'p', 'ws', 'TRL-1')));
  });

  test('aynı satırı değiştiren iki task: AI çözümüyle ikisi de girer', async (t) => {
    const w = setup(t, { extra: { parallel: 2, merge: { conflicts: 'ai' } }, ai: {
      develop: async (card, { repo }) => { await sleep(card === 'TRL-2' ? 150 : 10); edit(repo, `bir\n${card}\n`); return { status: 'done', commit_title: card, summary: card, questions: [] }; },
      resolve: (c, { repo }) => { edit(repo, 'bir\nTRL-1\nTRL-2\n'); return { resolved: true, summary: 'iki satır da korundu' }; },
    } });
    w.add(1); w.add(2); await w.run();
    assert.deepEqual(Object.values(w.where()), ['test', 'test']);
    const daily = w.branches().find((b) => b.startsWith('daily/'));
    assert.equal(sh(w.bare, 'show', `${daily}:app.txt`), 'bir\nTRL-1\nTRL-2');
    assert.ok(w.calls.some((c) => c.startsWith('resolve')));
  });

  test('çözüm kapalıyken çakışan task yamayla birlikte Doing\'e döner, güncel kodla yeniden yapılıp girer', async (t) => {
    let second = 0, feedback;
    const w = setup(t, { extra: { parallel: 2 }, ai: {
      develop: async (card, { repo, prompt }) => {
        if (card === 'TRL-2') { await sleep(150); if (++second === 2) { feedback = prompt; edit(repo, fs.readFileSync(path.join(repo, 'app.txt'), 'utf8') + 'TRL-2 sonra\n'); return { status: 'done', commit_title: 'ikinci', summary: 's', questions: [] }; } }
        edit(repo, `bir\n${card}\n`); return { status: 'done', commit_title: card, summary: card, questions: [] };
      },
    } });
    w.add(1); w.add(2); await w.run();
    assert.match(feedback, /çakıştı/);
    const patch = /yama olarak şurada: (.+?)\. Çalışma/.exec(feedback)[1];
    assert.ok(fs.existsSync(patch) && /TRL-2/.test(fs.readFileSync(patch, 'utf8')));
    assert.deepEqual(Object.values(w.where()), ['test', 'test']);
    const daily = w.branches().find((b) => b.startsWith('daily/'));
    assert.equal(sh(w.bare, 'show', `${daily}:app.txt`), 'bir\nTRL-1\nTRL-2 sonra');
  });

  test('bitmemiş işi olan worktree gece merge\'inden önce rafa kalkar ve yeni worktree\'de geri gelir', async (t) => {
    const w = setup(t, { extra: { parallel: 2 } });
    w.add(1); await w.run();                                   // TRL-1 test sütununda; ortak klasör hazır
    const card = w.cards[0];
    const e = w.engine();
    e.state.cards[card.id].status = 'ready';
    const git = await e.workspace(card, { write: true });
    fs.writeFileSync(path.join(git.dir, 'yarim.txt'), 'bitmemiş\n');
    await e.retireWorkspaces();
    const s = e.state.cards[card.id];
    assert.ok(s.shelf, 'raf oluşmadı');
    assert.ok(!fs.existsSync(git.dir));
    assert.equal(sh(w.repo, 'branch', '--list', 'task/*'), '');
    await e.prepareParallel(card);                              // yeni worktree + raftan geri yükleme
    assert.equal(fs.readFileSync(path.join(e.wsDir(card), 'yarim.txt'), 'utf8').trim(), 'bitmemiş');
    assert.equal(s.shelf, null);
  });
});
