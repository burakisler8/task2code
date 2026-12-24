import { apiRequest } from '../trackers/common.js';

/**
 * Bitbucket Cloud (REST 2.0). Kimlik: BITBUCKET_USERNAME (kullanıcı adı veya e-posta) + BITBUCKET_API_TOKEN.
 * Bitbucket merge isteğinde "yalnızca bu commit" güvencesi vermez; merge öncesi PR'ın ucu test edilen commit'le
 * karşılaştırılır. Çakışma ve yetki hataları merge çağrısının cevabında görünür.
 */
export class Bitbucket {
  constructor({ path }, { user = process.env.BITBUCKET_USERNAME, token = process.env.BITBUCKET_API_TOKEN, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    if (!user || !token) throw new Error('BITBUCKET_USERNAME ve BITBUCKET_API_TOKEN ortam değişkenleri tanımlı değil (docs/saglayicilar.md: Bitbucket)');
    this.path = path;
    this.base = 'https://api.bitbucket.org/2.0';
    this.auth = `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;
    this.fetch = fetchImpl;
    this.sleep = sleep;
  }

  request(method, url, body) { return apiRequest(this.fetch, 'Bitbucket', method, `${this.base}${url}`, { headers: { Authorization: this.auth }, body }); }
  prs(suffix = '') { return `/repositories/${this.path}/pullrequests${suffix}`; }

  async check() { return { ok: true, detail: `Bitbucket (${(await this.request('GET', '/user')).display_name})` }; }
  /** Derin denetim: depoya erişim ve yazma yetkisi. */
  async deepCheck() {
    const perm = await this.request('GET', `/user/permissions/repositories?q=${encodeURIComponent(`repository.full_name="${this.path}"`)}`).catch(() => null);
    const level = perm?.values?.[0]?.permission;
    return [{ ok: ['write', 'admin'].includes(level), name: 'Bitbucket yetkisi', detail: level ?? 'bulunamadı (yazma yetkisi gerekir)' }];
  }

  commitsUrl(branch) { return `https://bitbucket.org/${this.path}/commits/branch/${encodeURIComponent(branch)}`; }

  /** { state: 'open' | 'merged' | 'closed' } */
  async mr(id) {
    const pr = await this.request('GET', this.prs(`/${id}`));
    return { state: { OPEN: 'open', MERGED: 'merged' }[pr.state] ?? 'closed' };
  }

  /** → { id, url } */
  async openMr({ source, target, title, description }) {
    const q = encodeURIComponent(`source.branch.name="${source}" AND destination.branch.name="${target}"`);
    const existing = (await this.request('GET', this.prs(`?state=OPEN&q=${q}`))).values?.[0];
    const body = { title, description, source: { branch: { name: source } }, destination: { branch: { name: target } }, close_source_branch: true };
    const pr = existing ? await this.request('PUT', this.prs(`/${existing.id}`), body) : await this.request('POST', this.prs(), body);
    return { id: pr.id, url: pr.links.html.href };
  }

  async ci(sha) {
    const { values = [] } = await this.request('GET', `/repositories/${this.path}/commit/${sha}/statuses?pagelen=100`);
    if (values.some((s) => ['FAILED', 'STOPPED'].includes(s.state))) return 'failed';
    return values.some((s) => s.state === 'INPROGRESS') ? 'pending' : 'ok';
  }

  async mergeWhenReady(id, sha, waitMinutes) {
    const deadline = Date.now() + waitMinutes * 60_000;
    for (;;) {
      const pr = await this.request('GET', this.prs(`/${id}`));
      if (pr.state === 'MERGED') return { ok: true };
      if (pr.state !== 'OPEN') return { ok: false, reason: 'PR kapatılmış' };
      // Bitbucket kısa (12 karakter) hash de döndürebilir.
      if (!sha.startsWith(pr.source.commit.hash)) return { ok: false, reason: 'PR test edilen commit ile aynı değil' };
      const ci = await this.ci(sha);
      if (ci === 'failed') return { ok: false, reason: 'Bitbucket pipeline sonucu başarısız' };
      if (ci === 'ok') {
        try { await this.request('POST', this.prs(`/${id}/merge`), { type: 'pullrequest', merge_strategy: 'merge_commit', close_source_branch: true }); }
        catch (e) { return { ok: false, reason: `Bitbucket merge'e izin vermedi: ${e.message}` }; }
        for (let i = 0; i < 20; i++) {
          if ((await this.request('GET', this.prs(`/${id}`))).state === 'MERGED') return { ok: true };
          await this.sleep(3000);
        }
        return { ok: false, reason: 'merge isteği gönderildi ama tamamlanmadı' };
      }
      if (Date.now() > deadline) return { ok: false, reason: `${waitMinutes} dakikada hazır olmadı (${ci})` };
      await this.sleep(15_000);
    }
  }
}

export default { type: 'bitbucket', detect: (host) => host === 'bitbucket.org', create: (repo) => new Bitbucket(repo) };
