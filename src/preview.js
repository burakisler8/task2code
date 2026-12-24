import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { run } from './util.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (p) => (p === '/' ? 'ana' : p.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')) || 'sayfa';

/** Playwright komut satırı kuruluysa true. */
export async function playwrightReady(runner = run) {
  return (await runner('npx', ['--no-install', 'playwright', '--version'], { timeoutMs: 30_000 })).code === 0;
}

/**
 * Uygulamayı başlatır, adres yanıt verene kadar bekler, her yolun ekran görüntüsünü alır, uygulamayı kapatır.
 * Dönen değer kaydedilen dosya yolları. Playwright yoksa boş döner (hata değil).
 * Başlatma komutuna ortam değişkenleri verilmez: uygulama yalnızca kendi dizininde çalışır.
 */
export async function capture(preview, { stage, ticket, dir, repoDir }, { runner = run, spawnImpl = spawn, fetchImpl = fetch, ready = playwrightReady, env = {} } = {}) {
  if (!await ready(runner)) return [];
  fs.mkdirSync(dir, { recursive: true });
  const app = spawnImpl(preview.start, { cwd: repoDir, shell: true, stdio: 'ignore', env: { PATH: process.env.PATH, ...env }, detached: false });
  try {
    const until = Date.now() + (preview.readyTimeoutSec ?? 60) * 1000;
    for (;; await sleep(1000)) {
      if (Date.now() > until) throw new Error(`${preview.url} ${preview.readyTimeoutSec ?? 60} sn içinde yanıt vermedi`);
      try { if ((await fetchImpl(preview.url, { signal: AbortSignal.timeout(3000) })).status < 500) break; } catch { /* henüz açılmadı */ }
    }
    const files = [];
    for (const p of preview.paths ?? ['/']) {
      const file = path.join(dir, `${ticket}-${stage}-${slug(p)}.png`);
      const r = await runner('npx', ['--no-install', 'playwright', 'screenshot', '--full-page', new URL(p, preview.url).href, file], { timeoutMs: 60_000 });
      if (r.code === 0 && fs.existsSync(file)) files.push(file);
    }
    return files;
  } finally {
    if (process.platform === 'win32' && app.pid) await run('taskkill', ['/pid', String(app.pid), '/T', '/F'], { timeoutMs: 10_000 }).catch(() => {});
    else app.kill('SIGTERM');
  }
}
