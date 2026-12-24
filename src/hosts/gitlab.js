import { run } from '../util.js';

/** GitLab işlemleri glab üzerinden yapılır; oturum glab'ın kendi anahtarlığında kalır. */
export class GitLab {
  constructor({ host, path }, { runImpl = run, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.host = host;
    this.path = path;
    this.project = `projects/${encodeURIComponent(path)}`;
    this.run = runImpl;
    this.sleep = sleep;
  }

  async check() {
    const r = await this.run('glab', ['auth', 'status', '--hostname', this.host]);
    return { ok: r.code === 0, detail: `glab oturumu (${this.host})` };
  }

  /** Derin denetim: yetki düzeyi ve ana branch koruması. `branch`: ana branch adı. */
  async deepCheck(branch) {
    const p = await this.api('GET', this.project);
    const level = Math.max(p.permissions?.project_access?.access_level ?? 0, p.permissions?.group_access?.access_level ?? 0);
    const out = [{ ok: level >= 30, name: 'GitLab yetkisi', detail: `erişim düzeyi ${level} (en az 30 Developer gerekir)` }];
    const prot = await this.api('GET', `${this.project}/protected_branches/${encodeURIComponent(branch)}`).catch(() => null);
    const pushLevel = prot?.push_access_levels?.[0]?.access_level ?? 0;
    out.push({ ok: true, name: `${branch} koruması`, detail: prot ? `korumalı; merge ${level >= 40 ? 'yapılabilir' : 'için Maintainer gerekebilir'} (doğrudan push düzeyi ${pushLevel}). Önerilen mod: ${level >= 40 ? 'auto' : 'approval'}` : `korumasız; önerilen mod: approval` });
    return out;
  }

  commitsUrl(branch) { return `https://${this.host}/${this.path}/-/commits/${branch}`; }

  async api(method, url, fields = {}) {
    const args = ['api', '--hostname', this.host, '-X', method, url];
    for (const [k, v] of Object.entries(fields)) args.push('-f', `${k}=${v}`);
    const r = await this.run('glab', args, { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(`GitLab ${method} ${url.split('?')[0]}: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
    return JSON.parse(r.stdout);
  }

  rawMr(iid) { return this.api('GET', `${this.project}/merge_requests/${iid}`); }

  /** { state: 'open' | 'merged' | 'closed' } */
  async mr(iid) {
    const mr = await this.rawMr(iid);
    return { state: mr.state === 'opened' ? 'open' : mr.state };
  }

  /** → { id, url } */
  async openMr({ source, target, title, description }) {
    const q = `state=opened&source_branch=${encodeURIComponent(source)}&target_branch=${encodeURIComponent(target)}`;
    const existing = (await this.api('GET', `${this.project}/merge_requests?${q}`))[0];
    const mr = existing
      ? await this.api('PUT', `${this.project}/merge_requests/${existing.iid}`, { title, description })
      : await this.api('POST', `${this.project}/merge_requests`, { source_branch: source, target_branch: target, title, description, remove_source_branch: 'true' });
    return { id: mr.iid, url: mr.web_url };
  }

  /** Pipeline'ı bekler ve yalnızca test ettiğimiz commit'i (sha) merge eder. */
  async mergeWhenReady(iid, sha, waitMinutes) {
    const deadline = Date.now() + waitMinutes * 60_000;
    const WAIT = ['checking', 'preparing', 'unchecked', 'ci_still_running', 'approvals_syncing'];
    for (;;) {
      const mr = await this.rawMr(iid);
      if (mr.state === 'merged') return { ok: true, mr };
      if (mr.sha !== sha && !WAIT.includes(mr.detailed_merge_status)) return { ok: false, reason: 'MR test edilen commit ile aynı değil', mr };
      const ci = mr.head_pipeline?.status;
      if (['failed', 'canceled'].includes(ci)) return { ok: false, reason: `GitLab pipeline sonucu: ${ci}`, mr };
      const ciRunning = ['created', 'waiting_for_resource', 'preparing', 'pending', 'running'].includes(ci);
      if (!ciRunning && mr.sha === sha && mr.detailed_merge_status === 'mergeable') {
        await this.api('PUT', `${this.project}/merge_requests/${iid}/merge`, { sha, should_remove_source_branch: 'true' });
        // Merge arka planda tamamlanabilir; "merged" görülene kadar başarı sayılmaz.
        for (let i = 0; i < 20; i++) {
          const after = await this.rawMr(iid);
          if (after.state === 'merged') return { ok: true, mr: after };
          await this.sleep(3000);
        }
        return { ok: false, reason: 'merge isteği gönderildi ama tamamlanmadı', mr };
      }
      if (!ciRunning && !WAIT.includes(mr.detailed_merge_status) && mr.detailed_merge_status !== 'mergeable') {
        return { ok: false, reason: `GitLab merge'e izin vermiyor: ${mr.detailed_merge_status}`, mr };
      }
      if (Date.now() > deadline) return { ok: false, reason: `${waitMinutes} dakikada hazır olmadı (${ci ?? mr.detailed_merge_status})`, mr };
      await this.sleep(15_000);
    }
  }
}

export default { type: 'gitlab', detect: (host) => /gitlab/i.test(host), create: (repo) => new GitLab(repo) };
