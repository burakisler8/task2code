import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { LANGS } from './i18n.js';
import { ROOT } from './paths.js';
import { isTime, validateSchedule } from './schedule.js';
import { TRACKERS } from './trackers/index.js';
import { HOSTS, detectHost } from './hosts/index.js';
import { PROVIDERS } from './ai/index.js';

export { ROOT };

export const LIST_KEYS = ['backlog', 'todo', 'analyze', 'doing', 'review', 'fix', 'test', 'release'];
export const STAGES = ['analyze', 'develop', 'review', 'resolve'];

const WIN = process.platform === 'win32';
export const NOTIFY_EVENTS = ['blocked', 'merged', 'asked', 'released', 'test_failed'];

const DEFAULTS = {
  // Windows'ta eskisi gibi C:/ai-work; macOS ve Linux'ta ev klasörü.
  workRoot: WIN ? 'C:/ai-work' : path.join(os.homedir(), 'ai-work'),
  dryRun: true,
  lang: 'tr',               // botun task, commit ve MR'a yazdığı dil: tr | en
  sandbox: { type: 'none' }, // type: docker ise proje komutları (kurulum, test) kapsayıcıda çalışır
  notify: null,             // { type: slack | discord | teams, webhookEnv, on: [...], reportAt: "08:30" }
  preview: null,            // { start, url, paths, readyTimeoutSec }: önce/sonra ekran görüntüsü
  todoCheck: { at: ['09:00'] },
  // conflicts: ai → çakışmayı AI çözer (testler geçerse, insan onayıyla merge); notify → yalnızca haber verir
  merge: { at: '23:30', freezeAt: '22:30', mode: 'auto', waitMinutes: 30, conflicts: 'notify' },
  limits: { reviewRounds: 3, testFails: 3, stageMinutes: 45, testMinutes: 30 },
  ai: {
    analyze: { provider: 'claude', model: 'opus', budgetUsd: 2 },
    develop: { provider: 'claude', model: 'sonnet', budgetUsd: 6 },
    review: { provider: 'claude', model: 'opus', budgetUsd: 3 },
    resolve: { provider: 'claude', model: 'sonnet', budgetUsd: 3 },
  },
  parallel: 1,              // aynı anda kaç task üzerinde çalışılsın (1 = sırayla; >1 task başına git worktree)
  caveman: ['develop'],
  rtkDir: WIN ? path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'rtk') : path.join(os.homedir(), '.local', 'bin'),
  lists: { backlog: 'Backlog', todo: 'Todo', analyze: 'Analyze', doing: 'Doing', review: 'Review', fix: 'Fix', test: 'Test', release: 'Release' },
};

const PROJECT_DEFAULTS = { enabled: true, mainBranch: 'master', branchPrefix: 'daily/', ticketPrefix: 'TRL', mention: null, cardLabel: null, passEnv: [] };

const NESTED = ['merge', 'limits', 'lists'];

function overlay(base, over = {}) {
  const out = { ...base, ...over };
  for (const k of NESTED) out[k] = { ...base[k], ...(over?.[k] ?? {}) };
  // Her aşama ayrı ezilir: ai: { review: { provider: codex } } yalnızca review'ı değiştirir.
  out.ai = Object.fromEntries(STAGES.map((s) => {
    // Çakışma çözümü ayrıca belirtilmezse geliştirmeyi yapan AI'ı kullanır.
    const o = over?.ai?.[s] ?? (s === 'resolve' ? over?.ai?.develop : null) ?? {};
    // Sağlayıcı değişince eski sağlayıcının model ve bütçesi geçerli kalmaz.
    const own = o.provider && o.provider !== base.ai[s].provider ? o : { ...base.ai[s], ...o };
    return [s, own];
  }));
  return out;
}

/** git@host:grup/repo.git veya https://host/grup/repo(.git) */
export function parseRepo(url) {
  const m = /^(?:git@|ssh:\/\/git@|https?:\/\/(?:[^@/]+@)?)([^:/]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/.exec(url ?? '');
  return m ? { host: m[1], path: m[2] } : null;
}

/** `tracker: { type, ... }` ya da eski kısa yazım `board: <Trello adresi>`. */
function trackerOf(p) {
  return p.tracker ?? (p.board ? { type: 'trello', board: p.board } : null);
}

function resolveProject(project, w, errors) {
  const t = trackerOf(project);
  const tracker = t && TRACKERS[t.type];
  if (!t) errors.push(`${w}.tracker: { type: ${Object.keys(TRACKERS).join(' | ')}, ... } verilmeli`);
  else if (!tracker) errors.push(`${w}.tracker.type: "${t.type}" desteklenmiyor (${Object.keys(TRACKERS).join(', ')})`);
  else {
    const problems = tracker.validate(t);
    errors.push(...problems.map((e) => `${w}.tracker.${e}`));
    if (!problems.length) Object.assign(project, { trackerConfig: t, trackerId: tracker.identity(t), nativeKeys: tracker.nativeKeys });
  }

  const repo = parseRepo(project.repo);
  const type = project.gitHost ?? (repo && detectHost(repo.host));
  if (!repo) errors.push(`${w}.repo: git adresi olmalı (https://sunucu/grup/repo.git)`);
  else if (!HOSTS[type]) errors.push(`${w}.gitHost: sunucu "${repo.host}" tanınmadı; ${Object.keys(HOSTS).join(', ')} değerlerinden birini yaz`);
  else project.repoInfo = { type, ...repo };

  if (!project.commands?.test) errors.push(`${w}.commands.test: zorunlu; test komutu olmadan merge güvenli değil`);
  if (!project.nativeKeys && !/^[A-Z][A-Z0-9]*$/.test(project.ticketPrefix)) errors.push(`${w}.ticketPrefix: büyük harf ve rakam olmalı`);
  if (!['ai', 'notify'].includes(project.merge.conflicts)) errors.push(`${w}.merge.conflicts: ai veya notify olmalı`);
  if (!Number.isInteger(project.parallel) || project.parallel < 1 || project.parallel > 8) errors.push(`${w}.parallel: 1 ile 8 arasında tam sayı olmalı`);
  if (!['auto', 'approval', 'off'].includes(project.merge.mode)) errors.push(`${w}.merge.mode: auto, approval veya off olmalı`);
  if (!isTime(project.merge.at) || !isTime(project.merge.freezeAt) || project.merge.freezeAt > project.merge.at) {
    errors.push(`${w}.merge: freezeAt ve at "SS:DD" olmalı, freezeAt daha geç olamaz`);
  }
  for (const k of LIST_KEYS) if (typeof project.lists[k] !== 'string') errors.push(`${w}.lists.${k}: sütun adı olmalı`);
  for (const s of STAGES) {
    if (!PROVIDERS[project.ai[s].provider]) errors.push(`${w}.ai.${s}.provider: "${project.ai[s].provider}" desteklenmiyor (${Object.keys(PROVIDERS).join(', ')})`);
  }
  errors.push(...validateSchedule(project.todoCheck, `${w}.todoCheck`));
  if (!LANGS.includes(project.lang)) errors.push(`${w}.lang: ${LANGS.join(' veya ')} olmalı`);
  errors.push(...validateExtras(project, w));
}

/** sandbox, notify, preview ve tehlikeli AI kipi ayarları. */
function validateExtras(project, w) {
  const errors = [];
  const { sandbox: sb, notify: n, preview: pv } = project;
  if (!['none', 'docker'].includes(sb?.type)) errors.push(`${w}.sandbox.type: none veya docker olmalı`);
  if (sb?.type === 'docker' && !/^[\w][\w./:@-]*$/.test(sb.image ?? '')) errors.push(`${w}.sandbox.image: docker imaj adı olmalı (ör. node:22)`);
  if (sb?.network && !['bridge', 'none', 'host'].includes(sb.network)) errors.push(`${w}.sandbox.network: bridge, none veya host olmalı`);
  if (n) {
    if (!['slack', 'discord', 'teams'].includes(n.type)) errors.push(`${w}.notify.type: slack, discord veya teams olmalı`);
    if (!/^[A-Z][A-Z0-9_]*$/.test(n.webhookEnv ?? '')) errors.push(`${w}.notify.webhookEnv: adres değil, adresin tutulduğu ortam değişkeninin adı olmalı (ör. SLACK_WEBHOOK_URL)`);
    for (const e of n.on ?? []) if (!NOTIFY_EVENTS.includes(e)) errors.push(`${w}.notify.on: "${e}" bilinmiyor (${NOTIFY_EVENTS.join(', ')})`);
    if (n.reportAt !== undefined && !isTime(n.reportAt)) errors.push(`${w}.notify.reportAt: "SS:DD" olmalı`);
  }
  if (pv) {
    if (typeof pv.start !== 'string' || !pv.start) errors.push(`${w}.preview.start: uygulamayı başlatan komut olmalı`);
    if (!/^https?:\/\//.test(pv.url ?? '')) errors.push(`${w}.preview.url: http(s) adresi olmalı`);
    if (pv.paths !== undefined && !(Array.isArray(pv.paths) && pv.paths.every((x) => typeof x === 'string' && x.startsWith('/')))) errors.push(`${w}.preview.paths: "/" ile başlayan yolların listesi olmalı`);
  }
  // Gemini'nin dosya yazan aşamaları araçları onaysız çalıştırır; bilerek açılmalı.
  for (const s of ['develop', 'review', 'resolve']) {
    const a = project.ai[s];
    if (a.provider === 'gemini' && a.allowYolo !== true) errors.push(`${w}.ai.${s}: gemini bu aşamada araçları onaysız çalıştırır (komut sınırı yok). Riski kabul ediyorsan allowYolo: true yaz`);
  }
  return errors;
}

export function normalize(raw) {
  const { projects = [], ...globals } = raw ?? {};
  const base = overlay(DEFAULTS, globals);
  const errors = [];
  if (typeof base.workRoot !== 'string') errors.push('workRoot: klasör yolu olmalı');

  const list = (projects ?? []).map((p, i) => {
    const project = overlay({ ...base, ...PROJECT_DEFAULTS }, p);
    const w = `projects[${i}]${p?.id ? ` (${p.id})` : ''}`;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(project.id ?? '')) errors.push(`${w}.id: küçük harf, rakam ve tire kullan`);
    if (project.enabled) resolveProject(project, w, errors);
    return project;
  });

  const active = list.filter((p) => p.enabled);
  const seen = new Set();
  for (const p of list) {
    if (seen.has(p.id)) errors.push(`projects: "${p.id}" id'si iki kez kullanılmış`);
    seen.add(p.id);
  }
  for (const p of active) {
    const same = active.filter((o) => o !== p && o.trackerId && o.trackerId === p.trackerId);
    if (same.some((o) => !o.cardLabel || !p.cardLabel || o.cardLabel === p.cardLabel)) {
      errors.push(`${p.id}: aynı panoyu kullanan projelerin her birine farklı cardLabel gerekli`);
    }
    if (active.some((o) => o !== p && o.repoInfo && p.repoInfo && o.repoInfo.host === p.repoInfo.host && o.repoInfo.path === p.repoInfo.path && o.branchPrefix === p.branchPrefix)) {
      errors.push(`${p.id}: aynı repoyu kullanan projelerin branchPrefix değeri farklı olmalı`);
    }
  }
  if (errors.length) throw new Error('config.yaml hatalı:\n- ' + errors.join('\n- '));
  return { ...base, projects: active };
}

export function loadConfig(file = process.env.OTOMASYON_CONFIG || path.join(ROOT, 'config.yaml')) {
  return normalize(YAML.parse(fs.readFileSync(file, 'utf8')));
}
