import { run } from '../util.js';

/** Bir kontrol (check run + commit status) listesini "failed | pending | ok" özetine çevirir. */
export function ciState(checkRuns, combined) {
  const BAD = ['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure'];
  if (checkRuns.some((c) => c.status === 'completed' && BAD.includes(c.conclusion)) || ['failure', 'error'].includes(combined.state)) return 'failed';
  if (checkRuns.some((c) => c.status !== 'completed') || (combined.total_count > 0 && combined.state === 'pending')) return 'pending';
  return 'ok';
}

/** GitHub (github.com ve Enterprise) işlemleri gh üzerinden yapılır; oturum gh'nin kendi anahtarlığında kalır. */
export class GitHub {
  constructor({ host, path }, { runImpl = run, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.host = host;
    this.path = path;
    this.owner = path.split('/')[0];
    this.repo = `repos/${path}`;
    this.run = runImpl;
    this.sleep = sleep;
  }

  async check() {
    const r = await this.run('gh', ['auth', 'status', '--hostname', this.host]);
    return { ok: r.code === 0, detail: `gh oturumu (${this.host})` };
  }

  /** Derin denetim: push yetkisi ve ana branch koruması. */
  async deepCheck(branch) {
    const r = await this.api('GET', `repos/${this.path}`);
    const push = r.permissions?.push === true;
    const b = await this.api('GET', `repos/${this.path}/branches/${encodeURIComponent(branch)}`).catch(() => null);
    return [{ ok: push, name: 'GitHub push yetkisi', detail: push ? 'var' : 'yok (yazma erişimi gerekir)' },
      { ok: !!b, name: `${branch} branch'i`, detail: b ? `${b.protected ? 'korumalı' : 'korumasız'}; önerilen mod: ${b.protected ? 'approval' : 'auto'}` : 'bulunamadı' }];
  }

  commitsUrl(branch) { return `https://${this.host}/${this.path}/commits/${branch}`; }

  async api(method, url, fields = {}) {
    const args = ['api', '--hostname', this.host, '-X', method, url];
    for (const [k, v] of Object.entries(fields)) args.push('-f', `${k}=${v}`);
    const r = await this.run('gh', args, { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(`GitHub ${method} ${url.split('?')[0]}: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  }

  pull(n) { return this.api('GET', `${this.repo}/pulls/${n}`); }

  /** { state: 'open' | 'merged' | 'closed' } */
  async mr(n) {
    const pr = await this.pull(n);
    return { state: pr.merged ? 'merged' : pr.state };
  }

  /** → { id, url } */
  async openMr({ source, target, title, description }) {
    const q = `state=open&head=${encodeURIComponent(`${this.owner}:${source}`)}&base=${encodeURIComponent(target)}`;
    const existing = (await this.api('GET', `${this.repo}/pulls?${q}`))[0];
    const pr = existing
      ? await this.api('PATCH', `${this.repo}/pulls/${existing.number}`, { title, body: description })
      : await this.api('POST', `${this.repo}/pulls`, { head: source, base: target, title, body: description });
    return { id: pr.number, url: pr.html_url };
  }

  async ci(sha) {
    const [runs, combined] = await Promise.all([this.api('GET', `${this.repo}/commits/${sha}/check-runs?per_page=100`), this.api('GET', `${this.repo}/commits/${sha}/status`)]);
    return ciState(runs.check_runs ?? [], combined ?? {});
  }

  /** Kontrolleri bekler ve yalnızca test ettiğimiz commit'i (sha) merge eder. */
  async mergeWhenReady(n, sha, waitMinutes) {
    const start = Date.now();
    const deadline = start + waitMinutes * 60_000;
    for (;;) {
      const pr = await this.pull(n);
      if (pr.merged) return { ok: true };
      if (pr.state === 'closed') return { ok: false, reason: 'PR kapatılmış' };
      if (pr.head.sha !== sha) return { ok: false, reason: 'PR test edilen commit ile aynı değil' };
      const ci = await this.ci(sha);
      if (ci === 'failed') return { ok: false, reason: 'GitHub kontrolleri (CI) başarısız' };
      const s = pr.mergeable_state;
      if (ci === 'ok' && ['clean', 'unstable', 'has_hooks'].includes(s)) {
        await this.api('PUT', `${this.repo}/pulls/${n}/merge`, { sha, merge_method: 'merge' });
        for (let i = 0; i < 20; i++) {
          if ((await this.pull(n)).merged) return { ok: true };
          await this.sleep(3000);
        }
        return { ok: false, reason: 'merge isteği gönderildi ama tamamlanmadı' };
      }
      if (s === 'dirty') return { ok: false, reason: 'ana branch ile çakışma var' };
      if (s === 'behind') return { ok: false, reason: 'branch ana branch\'in gerisinde kaldı' };
      // Kontroller henüz kaydolmamışken "blocked" görünebilir; kısa süre beklenir.
      const settled = ci === 'ok' && !['unknown', null, undefined].includes(s) && (s !== 'blocked' || Date.now() - start > 90_000);
      if (settled) return { ok: false, reason: `GitHub merge'e izin vermiyor: ${s} (gerekli onay veya dal koruması olabilir)` };
      if (Date.now() > deadline) return { ok: false, reason: `${waitMinutes} dakikada hazır olmadı (${ci}, ${s})` };
      await this.sleep(15_000);
    }
  }
}

export default { type: 'github', detect: (host) => host === 'github.com' || /github/i.test(host), create: (repo) => new GitHub(repo) };
