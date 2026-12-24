/** Uçtan uca akış testleri: gerçek git deposu; sahte Trello, GitLab ve Claude. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { normalize } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { Git } from '../src/git.js';

Object.assign(process.env, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' });
export const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const NAMES = { backlog: 'Backlog', todo: 'Todo', analyze: 'Analyze', doing: 'Doing', review: 'Review', fix: 'Fix', test: 'Test', release: 'Release' };

export function setup(t, { ai, merge = {}, start = '2026-12-24T10:00:00', extra = {}, capture = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oto-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const bare = path.join(root, 'origin.git'), seed = path.join(root, 'seed');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'master', bare]);
  execFileSync('git', ['clone', '-q', bare, seed], { stdio: 'ignore' });
  fs.writeFileSync(path.join(seed, 'app.txt'), 'bir\n');
  sh(seed, 'checkout', '-q', '-B', 'master'); sh(seed, 'add', '-A'); sh(seed, 'commit', '-qm', 'ilk'); sh(seed, 'push', '-q', 'origin', 'master');

  const w = { root, bare, seed, now: new Date(start), cards: [], comments: {}, calls: [], testResults: [], maxDoing: 0, tick: 0 };
  const project = normalize({ workRoot: root, dryRun: false, merge, projects: [{ id: 'p', board: 'https://trello.com/b/AAAA1111/x', repo: 'git@gitlab.h:g/r.git', commands: { test: 'x' }, ...extra }] }).projects[0];
  const stamp = () => new Date(w.now.getTime() + ++w.tick).toISOString();
  const tracker = {
    mention: (u) => `@${u}`,
    lists: async () => Object.entries(NAMES).map(([id, name]) => ({ id, name })),
    cards: async () => structuredClone(w.cards),
    move: async (id, list) => { w.cards.find((c) => c.id === id).idList = list; w.maxDoing = Math.max(w.maxDoing, w.cards.filter((c) => ['doing', 'review', 'fix'].includes(c.idList) && !c.labels.length).length); },
    comment: async (id, text) => { (w.comments[id] ??= []).push({ bot: true, text, date: stamp() }); return {}; },
    humanComments: async (id) => (w.comments[id] ?? []).filter((c) => !c.bot),
    creatorUsername: async () => 'qa1',
    checklists: async () => '',
    setBlocked: async (id) => { w.cards.find((c) => c.id === id).labels = [{ name: 'blocked' }]; },
    downloadAttachments: async () => ({ saved: [], links: [] }),
    attachFile: async (id, file, name) => { (w.attached ??= []).push({ id, name }); },
  };
  w.sent = [];
  const host = {
    commitsUrl: (b) => `https://git.test/commits/${b}`,
    openMr: async (o) => { w.mrOptions = o; return { id: 7, url: 'https://mr/7' }; },
    mergeWhenReady: async (_i, sha) => {
      if (w.mergeError) throw new Error(w.mergeError);
      w.mergeNow(sha); return { ok: true };
    },
    mr: async () => ({ state: w.mrState ?? 'opened' }),
  };
  w.mergeNow = (sha) => { sh(seed, 'fetch', '-q'); sh(seed, 'checkout', '-q', 'master'); sh(seed, 'pull', '-q'); sh(seed, 'merge', '-q', '--no-ff', '-m', 'Merge', sha); sh(seed, 'push', '-q', 'origin', 'master'); };
  const repo = path.join(root, 'p', 'repo');
  const defaults = {
    analyze: () => ({ analysis_md: '# analiz', questions: [] }),
    develop: (card, where) => { fs.writeFileSync(path.join(where ?? repo, `${card}.txt`), 'kod\n'); return { status: 'done', commit_title: `Claude: ${card} eklendi`, summary: 'özet', questions: [] }; },
    review: () => ({ approved: true, summary: 'iyi', issues: [] }),
    resolve: () => ({ resolved: false, summary: 'çözülemedi' }),
  };
  const fake = async (stage, { prompt, cwd }) => {
    const card = /(?:Task|Kart): (TRL-\d+)/.exec(prompt)?.[1] ?? 'MERGE';
    w.calls.push(`${stage} ${card}`);
    const where = cwd ?? repo;
    const data = await (ai?.[stage]?.(card, { prompt, repo: where, w }) ?? defaults[stage](card, where));
    return data.kind ? data : { kind: 'ok', cost: 0.1, data };
  };
  w.engine = () => new Engine({
    project, tracker, host, runAi: fake, dir: path.join(root, 'p'), now: () => w.now, notifier: project.notify ? async (m) => { w.sent.push(m); } : null, capture, log: (m) => (w.log ??= []).push(m),
    git: new Git(repo, bare, 'master'), runTests: async () => w.testResults.shift() ?? { code: 0, stdout: '', stderr: '' },
  });
  w.repo = repo;
  w.add = (n, list = 'todo') => w.cards.push({ id: `c${n}`, idShort: n, name: `Kart ${n}`, desc: '', url: `https://trello/c/${n}`, idList: list, pos: n, labels: [] });
  w.where = () => Object.fromEntries(w.cards.map((c) => [c.id, c.idList]));
  w.run = async (time) => { if (time) w.now = new Date(time); const e = w.engine(); await e.tick(); return e; };
  w.master = () => sh(bare, 'ls-tree', '--name-only', 'master').split('\n');
  w.branches = () => sh(bare, 'branch', '--format=%(refname:short)').split('\n');
  return w;
}
