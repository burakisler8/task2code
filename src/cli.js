#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { LIST_KEYS, STAGES, loadConfig } from './config.js';
import { Engine } from './engine.js';
import { Git } from './git.js';
import { HOSTS } from './hosts/index.js';
import { TRACKERS } from './trackers/index.js';
import { PROVIDERS, runAi } from './ai/index.js';
import { acquireLock, createLogger, readJson, run, writeFileAtomic } from './util.js';
import { makeCommandRunner } from './sandbox.js';
import { capture as takeShots } from './preview.js';
import { makeNotifier } from './notify.js';
import { buildReport } from './report.js';
import { panelHtml } from './panel.js';
import { buildProject, wizard } from './init.js';
import { createServer } from './server.js';
import { readEvents, readUsage } from './events.js';

const HELP = `Kullanım: node src/cli.js <komut>
  tick                 Zamanı gelen işleri yapar (Görev Zamanlayıcı bunu çağırır)
  tick --deneme        Hiçbir şey yazmadan sıradaki işi gösterir
  kontrol              Anahtarları, araçları, takip sistemini ve repoları denetler
  kontrol --derin      Ayrıca yetkileri (izinler, branch koruması) denetler ve merge modu önerir
  init                 Soru-cevapla config.yaml proje bölümü üretir (ekrana yazar)
  rapor <proje>        Son 24 saatin özetini yazar; --gonder ile bildirim kanalına da yollar
  panel [dosya]        Durum sayfasını (tek HTML dosyası) üretir
  geri-al <proje> <NO> Merge edilmiş bir task'ı geri alan MR açar
  not <proje> <metin>  Projenin notlarına (notlar.md) satır ekler; AI bunu veri olarak görür
  dinle                Webhook dinler (WEBHOOK_SECRET); tetiklenince tick çalışır
  dongu [dakika]       Her N dakikada bir tick çalıştırır (varsayılan 5)
  durum                Kartların durumunu ve harcamayı gösterir
  pano-kur <proje>     Takip sisteminde eksik olan sütunları açar (destekleyenlerde)
  merge <proje>        Gece merge'ini şimdi yapar`;

const [command, ...args] = process.argv.slice(2);

const makeTracker = (project) => TRACKERS[project.trackerConfig.type].create(project.trackerConfig);
const makeHost = (project) => HOSTS[project.repoInfo.type].create(project.repoInfo);

function makeEngine(project, config, log) {
  const dir = path.join(config.workRoot, project.id);
  const git = new Git(path.join(dir, 'repo'), project.repo, project.mainBranch);
  const runTests = makeCommandRunner(project, git.dir);
  const notifier = makeNotifier(project.notify, { onError: (e) => log(`[${project.id}] bildirim: ${e.message}`) });
  const capture = project.preview ? (info) => takeShots(project.preview, info) : null;
  return new Engine({ project, tracker: makeTracker(project), git, host: makeHost(project), runAi, runTests, dir, notifier, capture, log: (m) => log(`[${project.id}] ${m}`) });
}

const findProject = (config, id) => {
  const p = config.projects.find((x) => x.id === id);
  if (!p) throw new Error(`Etkin proje bulunamadı: ${id ?? '(verilmedi)'}. Tanımlılar: ${config.projects.map((x) => x.id).join(', ') || 'yok'}`);
  return p;
};

async function withLock(config, log, fn) {
  const release = acquireLock(path.join(config.workRoot, 'tick.lock'));
  if (!release) return log('Önceki tur sürüyor, bu tur atlandı');
  try { await fn(); } finally { release(); }
}

async function tick(config, preview) {
  const log = createLogger(config.workRoot);
  if (!config.projects.length) return log('Etkin proje yok (config.yaml → projects)');
  await withLock(config, log, async () => {
    const pauseFile = path.join(config.workRoot, 'bekle.json');
    const { until } = readJson(pauseFile, {});
    if (!preview && until && new Date(until) > new Date()) return;
    for (const project of config.projects) {
      try {
        const engine = makeEngine(project, config, log);
        if (preview || project.dryRun) {
          const p = await engine.preview();
          log(`[${project.id}] DENEME ${LIST_KEYS.map((k) => `${project.lists[k]}:${p.counts[k]}`).join(' ')} → sıradaki iş: ${p.action ? `${p.action.type} ${p.action.card?.name ?? ''}` : 'yok'}`);
        } else await engine.tick();
      } catch (e) {
        log(`[${project.id}] HATA: ${e.message}`);
        process.exitCode = 1;
        if (e.message.startsWith('kullanım sınırı')) {
          writeFileAtomic(pauseFile, JSON.stringify({ until: new Date(Date.now() + 30 * 60_000).toISOString() }));
          log('AI kullanım sınırı doldu, 30 dakika bekleniyor');
          break;
        }
      }
    }
  });
}

async function check(config, deep) {
  let failed = false;
  const report = (ok, name, detail = '') => { if (!ok) failed = true; console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `: ${detail}` : ''}`); };
  const attempt = async (name, fn) => {
    try { const r = await fn(); report(r.ok, name, r.detail); return r.ok; } catch (e) { report(false, name, e.message); return false; }
  };
  const used = new Set(config.projects.flatMap((p) => STAGES.map((s) => p.ai[s].provider)));
  for (const name of used.size ? used : ['claude']) await attempt(`AI: ${name}`, () => PROVIDERS[name].check());
  if (used.has('claude')) console.log(`${fs.existsSync(path.join(config.rtkDir, process.platform === 'win32' ? 'rtk.exe' : 'rtk')) ? '✓' : '-'} rtk (isteğe bağlı, token tasarrufu; yalnızca Claude): ${config.rtkDir}`);
  if (!config.projects.length) console.log('- Etkin proje yok; config.yaml → projects bölümüne ekle');
  for (const p of config.projects) {
    console.log(`\n${p.id}${p.dryRun ? ' (deneme modu)' : ''}  [${p.trackerConfig.type} · ${p.repoInfo.type} · ${STAGES.map((s) => `${s}:${p.ai[s].provider}`).join(' ')}]`);
    await attempt(`Git sunucusu (${p.repoInfo.type})`, () => makeHost(p).check());
    const heads = await run('git', ['ls-remote', '--heads', p.repo, `refs/heads/${p.mainBranch}`], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
    report(heads.code === 0 && heads.stdout.trim() !== '', `Repo ve ${p.mainBranch}`, heads.stderr.trim().split('\n')[0]);
    let tracker;
    try { tracker = makeTracker(p); } catch (e) { report(false, `Takip sistemi (${p.trackerConfig.type})`, e.message); continue; }
    if (!await attempt(`Takip sistemi (${p.trackerConfig.type})`, () => tracker.check())) continue;
    await attempt('Sütunlar', async () => {
      const names = (await tracker.lists()).map((l) => l.name.trim().toLocaleLowerCase('tr'));
      const missing = LIST_KEYS.map((k) => p.lists[k]).filter((n) => !names.includes(n.trim().toLocaleLowerCase('tr')));
      return { ok: !missing.length, detail: missing.length ? `eksik: ${missing.join(', ')}` : '' };
    });
    if (deep) {
      for (const [name, target, args] of [['takip sistemi', tracker, []], ['git sunucusu', makeHost(p), [p.mainBranch]]]) {
        if (!target.deepCheck) { console.log(`- ${name}: derin denetim yok`); continue; }
        try { for (const r of await target.deepCheck(...args)) report(r.ok, r.name, r.detail); } catch (e) { report(false, `Derin denetim (${name})`, e.message); }
      }
      if (p.sandbox?.type === 'docker') await attempt('Docker', async () => { const r = await run('docker', ['info', '--format', '{{.ServerVersion}}']); return { ok: r.code === 0, detail: r.code === 0 ? r.stdout.trim() : 'docker çalışmıyor' }; });
    }
  }
  if (failed) process.exitCode = 1;
}

function status(config) {
  for (const p of config.projects) {
    const dir = path.join(config.workRoot, p.id);
    const s = readJson(path.join(dir, 'state.json'), { cards: {} });
    console.log(`\n${p.id}  branch: ${s.daily?.branch ?? '-'}${s.pendingMr ? `  onay bekleyen: ${s.pendingMr.url}` : ''}`);
    const log = path.join(dir, 'kullanim.jsonl');
    const usage = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    for (const c of Object.values(s.cards)) {
      const usd = usage.filter((u) => u.ticket === c.ticket).reduce((t, u) => t + u.usd, 0);
      console.log(`  ${c.ticket}  ${c.tested ? 'testi geçti' : { new: 'analiz sırasında', waiting: 'cevap bekliyor', ready: 'geliştirmede/sırada' }[c.status]}  $${usd.toFixed(2)}  ${c.name}`);
    }
    const month = new Date().toISOString().slice(0, 7);
    console.log(`  Bu ay tahmini maliyet: $${usage.filter((u) => u.at.startsWith(month)).reduce((t, u) => t + u.usd, 0).toFixed(2)}`);
  }
}

async function setupBoard(config, id) {
  const p = findProject(config, id);
  const tracker = makeTracker(p);
  const names = (await tracker.lists()).map((l) => l.name.trim().toLocaleLowerCase('tr'));
  const missing = LIST_KEYS.map((k) => p.lists[k]).filter((n) => !names.includes(n.trim().toLocaleLowerCase('tr')));
  if (!missing.length) return console.log('Bütün sütunlar zaten var.');
  if (!tracker.createList) throw new Error(`${p.trackerConfig.type} sütun açmayı desteklemiyor; şu durumları elle ekle: ${missing.join(', ')}`);
  for (const name of missing) { await tracker.createList(name); console.log(`+ ${name}`); }
}

function report(config, id, send) {
  const p = findProject(config, id);
  const dir = path.join(config.workRoot, p.id);
  const text = buildReport({ project: p, events: readEvents(dir), usage: readUsage(dir), state: readJson(path.join(dir, 'state.json'), { cards: {} }) });
  console.log(text);
  if (!send) return;
  const notifier = makeNotifier(p.notify, { onError: (e) => console.error(e.message) });
  if (!notifier) throw new Error('Projede notify ayarı yok ya da webhook ortam değişkeni tanımlı değil');
  return notifier(text);
}

async function revert(config, id, ticket) {
  const p = findProject(config, id);
  if (!ticket) throw new Error('Kullanım: geri-al <proje> <TASK-NO>');
  const log = createLogger(config.workRoot);
  await withLock(config, log, async () => {
    const mr = await makeEngine(p, config, log).revertTask(ticket);
    console.log(`Geri alma isteği açıldı: ${mr.url}`);
  });
}

function addNote(config, id, text) {
  const p = findProject(config, id);
  if (!text) throw new Error('Kullanım: not <proje> "metin"');
  const file = path.join(config.workRoot, p.id, 'notlar.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `- ${text.replace(/\s+/g, ' ').trim()}\n`);
  console.log(`Eklendi: ${file}`);
}

async function listen(config) {
  const log = createLogger(config.workRoot);
  const port = Number(process.env.PORT ?? 8787);
  const server = createServer({ secret: process.env.WEBHOOK_SECRET, onTick: () => tick(config, false), log });
  await new Promise((resolve) => server.listen(port, resolve));
  log(`Webhook dinleniyor: :${port}/hook/<WEBHOOK_SECRET>`);
  await tick(config, false);
  await new Promise(() => {});
}

async function loop(config, minutes = 5) {
  const every = Math.max(1, Number(minutes) || 5) * 60_000;
  for (;;) { await tick(config, false); await new Promise((r) => setTimeout(r, every)); }
}

async function mergeNow(config, id) {
  const p = findProject(config, id);
  if (p.dryRun) throw new Error('Proje deneme modunda (dryRun: true)');
  const log = createLogger(config.workRoot);
  await withLock(config, log, async () => {
    const engine = makeEngine(p, config, log);
    if (!engine.state.daily) return log('Açık günlük branch yok');
    if (engine.state.pendingMr) return log(`Onay bekleyen MR var: ${engine.state.pendingMr.url}`);
    await engine.loadBoard();
    try { await engine.merge(); } finally { engine.save(); }
    await engine.tick();
  });
}

try {
  const config = ['tick', 'kontrol', 'durum', 'pano-kur', 'merge', 'rapor', 'panel', 'geri-al', 'not', 'dinle', 'dongu'].includes(command) ? loadConfig() : null;
  if (command === 'tick') await tick(config, args.includes('--deneme'));
  else if (command === 'kontrol') await check(config, args.includes('--derin'));
  else if (command === 'init') console.log('\n' + buildProject(await wizard()));
  else if (command === 'rapor') await report(config, args[0], args.includes('--gonder'));
  else if (command === 'panel') { const f = path.resolve(args[0] ?? path.join(config.workRoot, 'panel.html')); writeFileAtomic(f, panelHtml(config.projects, config.workRoot)); console.log(`Yazıldı: ${f}`); }
  else if (command === 'geri-al') await revert(config, args[0], args[1]);
  else if (command === 'not') addNote(config, args[0], args.slice(1).join(' '));
  else if (command === 'dinle') await listen(config);
  else if (command === 'dongu') await loop(config, args[0]);
  else if (command === 'durum') status(config);
  else if (command === 'pano-kur') await setupBoard(config, args[0]);
  else if (command === 'merge') await mergeNow(config, args[0]);
  else { console.log(HELP); if (command) process.exitCode = 1; }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
