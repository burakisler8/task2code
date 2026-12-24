import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Windows'ta npm ile kurulan araçlar (codex, gemini) `.cmd` dosyasıdır ve doğrudan çalıştırılamaz.
 * Böyle bir dosya bulunursa cmd.exe üzerinden, her argüman tırnaklanarak çalıştırılır.
 */
export function resolveWindowsShim(cmd, args, env = process.env) {
  if (process.platform !== 'win32' || /[\\/]/.test(cmd) && /\.exe$/i.test(cmd)) return null;
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const names = /\.(cmd|bat|exe)$/i.test(cmd) ? [cmd] : ['.exe', '.cmd', '.bat'].map((e) => cmd + e);
  for (const dir of path.isAbsolute(cmd) ? [''] : dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      if (!fs.existsSync(file)) continue;
      if (!/\.(cmd|bat)$/i.test(file)) return null;
      // cmd.exe tırnağı ve %DEĞİŞKEN% genişletmesini güvenle kaçışlamak mümkün değil; sessizce bozmak yerine reddedilir.
      if (args.some((x) => /["%\r\n]/.test(x))) return { error: `${path.basename(file)} aracına " veya % içeren argüman güvenle iletilemez` };
      const q = (a) => `"${String(a).replace(/"/g, '""')}"`;
      return { cmd: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${[file, ...args].map(q).join(' ')}"`] };
    }
  }
  return null;
}

/** Süreç çalıştırır; hata fırlatmaz, sonucu döndürür. Zaman aşımında alt süreçleri de kapatır. */
export function run(cmd, args = [], { cwd, input, timeoutMs = 120_000, env = process.env, shell = false } = {}) {
  return new Promise((resolve) => {
    let stdout = '', stderr = '', timedOut = false;
    const shim = shell ? null : resolveWindowsShim(cmd, args, env);
    if (shim?.error) return resolve({ code: -1, stdout, stderr: shim.error, timedOut });
    const child = shim
      ? spawn(shim.cmd, shim.args, { cwd, env, windowsHide: true, windowsVerbatimArguments: true })
      : spawn(cmd, args, { cwd, env, shell, windowsHide: true, detached: process.platform !== 'win32' });
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* zaten bitmiş */ }
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.stdin.on('error', () => {});
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + e.message, timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: timedOut ? -1 : code, stdout, stderr, timedOut }); });
    child.stdin.end(input ?? '');
  });
}

/** Yarım kalan yazmada dosya bozulmasın diye önce geçici dosyaya yazar. */
export function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export const pad = (n) => String(n).padStart(2, '0');
export const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function tail(text, lines) {
  // ANSI renk kodları yorumlarda çöp gibi görünür.
  return text.replace(/\x1b\[[0-9;]*m/g, '').trimEnd().split(/\r?\n/).slice(-lines).join('\n');
}

const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|WEBHOOK/i;

/** AI aracının kendi anahtarları (ör. ANTHROPIC_API_KEY) gizli sayılmaz; `keep` ile belirtilir. */
export const DEFAULT_KEEP = /^(ANTHROPIC_|CLAUDE_CODE_OAUTH)/;

/** AI araçlarına ve proje testlerine giden ortamdan gizli değişkenleri çıkarır. */
export function safeEnv(passEnv = [], extraPath = [], keep = DEFAULT_KEEP) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^CLAUDECODE$|^CLAUDE_CODE_(ENTRYPOINT|SESSION|SSE)/.test(k)) continue;
    if (SECRET_NAME.test(k) && !keep.test(k) && !passEnv.includes(k)) continue;
    env[k] = v;
  }
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = [...extraPath, env[pathKey]].filter(Boolean).join(path.delimiter);
  return env;
}

export function createLogger(workRoot, { quiet = false } = {}) {
  return (message) => {
    const now = new Date();
    const line = `${localDate(now)} ${localTime(now)}:${pad(now.getSeconds())} ${message}`;
    if (!quiet) console.log(line);
    const dir = path.join(workRoot, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${localDate(now)}.log`), line + '\n');
  };
}

/** Aynı anda tek tick çalışsın. Kilidi alan süreç ölmüşse kilit devralınır. */
export function acquireLock(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => fs.rmSync(file, { force: true });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(file, 'utf8'));
      try { process.kill(pid, 0); if (pid) return null; } catch (err) { if (err.code === 'EPERM') return null; }
      fs.rmSync(file, { force: true });
    }
  }
  return null;
}

/** Aynı anda tek işin girebildiği kilit (paralel çalışmada ortak depoyu korur). */
export class Mutex {
  #tail = Promise.resolve();
  /** fn bittiğinde (hata olsa da) kilit sıradakine geçer. Sonucunu döndürür. */
  run(fn) {
    const result = this.#tail.then(fn);
    this.#tail = result.then(() => {}, () => {});
    return result;
  }
}
