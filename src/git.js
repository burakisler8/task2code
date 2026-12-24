import fs from 'node:fs';
import path from 'node:path';
import { run } from './util.js';

const ENV = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_EDITOR: 'true', LC_ALL: 'C' };

/** Bir projenin çalışma kopyası. Bu klasörde yalnızca otomasyon çalışır, elle iş yapılmamalı. */
export class Git {
  constructor(dir, url, mainBranch) { this.dir = dir; this.url = url; this.main = mainBranch; }

  async try(...args) {
    return run('git', args, { cwd: this.dir, env: { ...process.env, ...ENV }, timeoutMs: 600_000 });
  }

  async git(...args) {
    const r = await this.try(...args);
    if (r.code !== 0) throw new Error(`git ${args.slice(0, 2).join(' ')} başarısız: ${(r.stderr || r.stdout).trim().slice(-600)}`);
    return r.stdout.trim();
  }

  async ensureClone() {
    if (fs.existsSync(path.join(this.dir, '.git'))) return;
    fs.mkdirSync(path.dirname(this.dir), { recursive: true });
    const r = await run('git', ['clone', this.url, this.dir], { env: { ...process.env, ...ENV }, timeoutMs: 1_800_000 });
    if (r.code !== 0) throw new Error(`git clone başarısız: ${r.stderr.trim().slice(-600)}`);
  }

  /** Aynı depoyu paylaşan başka bir çalışma klasörü (git worktree) için Git nesnesi. */
  child(dir) { return new Git(dir, this.url, this.main); }

  fetch() { return this.git('fetch', '--prune', 'origin'); }
  head() { return this.git('rev-parse', 'HEAD'); }
  async dirty() { return (await this.git('status', '--porcelain')) !== ''; }
  async remoteHas(branch) { return (await this.git('ls-remote', '--heads', 'origin', `refs/heads/${branch}`)) !== ''; }
  async isAncestor(a, b) { return (await this.try('merge-base', '--is-ancestor', a, b)).code === 0; }

  async discard() {
    await this.try('cherry-pick', '--quit');
    await this.git('reset', '--hard');
    await this.git('clean', '-fd');
  }

  /** Kart analizi için: günlük branch varsa onu, yoksa güncel ana branch'i açar. */
  async checkoutForReading(daily) {
    if (daily) return this.git('checkout', daily);
    await this.git('checkout', '--detach', `origin/${this.main}`);
  }

  /** Bugünün branch'ini ana branch'ten açar. Aynı isim doluysa -2, -3 ekler. */
  async createDaily(name) {
    let branch = name;
    for (let i = 2; (await this.remoteHas(branch)) || (await this.try('rev-parse', '--verify', `refs/heads/${branch}`)).code === 0; i++) branch = `${name}-${i}`;
    await this.git('checkout', '--no-track', '-b', branch, `origin/${this.main}`);
    await this.git('push', '-u', 'origin', branch);
    return branch;
  }

  async syncDaily(branch) {
    await this.git('checkout', branch);
    if (await this.isAncestor('HEAD', `origin/${branch}`)) await this.git('merge', '--ff-only', `origin/${branch}`);
  }

  /** Commit edilmemiş işin tamamını ağaç (tree) olarak kaydeder. */
  async writeTree() {
    await this.git('add', '-A');
    return this.git('write-tree');
  }

  changedFiles(from, to) {
    return this.git('diff', '--name-only', '--no-renames', '-z', from, to).then((s) => s.split('\0').filter(Boolean));
  }

  /** Verilen dosyaları eski ağaçtaki hâline döndürür; orada yoksa siler. */
  async restoreFiles(tree, files) {
    for (const f of files) {
      if ((await this.try('cat-file', '-e', `${tree}:${f}`)).code === 0) await this.git('checkout', tree, '--', f);
      else await this.git('rm', '-f', '--', f);
    }
  }

  async stagedDiff() {
    await this.git('add', '-A');
    return this.git('diff', '--cached', '--no-color');
  }

  /** Yarım işi yerel bir ref'e kaldırır ve çalışma alanını temizler. Bu commit'ler hiç push edilmez. */
  async shelve(ticket) {
    const sha = await this.commitTree(await this.writeTree(), await this.head(), ticket);
    await this.saveShelf(ticket, sha);
    await this.discard();
    return sha;
  }
  commitTree(tree, parent, ticket) { return this.git('commit-tree', tree, '-p', parent, '-m', `raf ${ticket}`); }
  saveShelf(ticket, sha) { return this.git('update-ref', `refs/raf/${ticket}`, sha); }

  async unshelve(sha) {
    if ((await this.try('cherry-pick', '-n', sha)).code === 0) return true;
    await this.discard();
    return false;
  }

  async commit(message) {
    await this.git('add', '-A');
    await this.git('commit', '-m', message);
    return this.head();
  }

  async revert(sha, message) {
    if ((await this.try('revert', '--no-commit', sha)).code !== 0) return false;
    if ((await this.try('diff', '--cached', '--quiet')).code !== 0) await this.git('commit', '-m', message);
    else await this.try('revert', '--quit');
    return true;
  }

  /**
   * Ana branch'ten yeni bir dal açar, verilen commit'leri tek bir commit'te geri alır.
   * Çakışırsa her şeyi temizler ve false döner.
   */
  async revertBranch(name, shas, message) {
    await this.discard();
    await this.git('checkout', '--no-track', '-B', name, `origin/${this.main}`);
    for (const sha of [...shas].reverse()) {
      if ((await this.try('revert', '--no-commit', sha)).code !== 0) {
        await this.try('revert', '--abort');
        await this.discard();
        await this.git('checkout', '--detach', `origin/${this.main}`);
        await this.try('branch', '-D', name);
        return false;
      }
    }
    if ((await this.try('diff', '--cached', '--quiet')).code === 0) { await this.git('checkout', '--detach', `origin/${this.main}`); await this.try('branch', '-D', name); return false; }
    await this.git('commit', '-m', message);
    return true;
  }

  // ---- çakışma çözümü ----

  /** Çözülmemiş (çakışmalı) dosyalar. */
  async conflicted() { return (await this.git('diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean); }

  /**
   * Ana branch'i günlük branch'e almayı dener. Çakışırsa birleştirmeyi YARIM bırakır
   * ve çakışan dosyaları döndürür; çağıran ya çözer (concludeMerge) ya da abortOperation çağırır.
   */
  async beginMergeMain() {
    if ((await this.try('merge', '--no-edit', `origin/${this.main}`)).code === 0) return { ok: true, files: [] };
    return { ok: false, files: await this.conflicted() };
  }

  /** Verilen commit'i çalışma kopyasına uygular; çakışırsa yarım bırakır. */
  async cherryPick(sha) {
    if ((await this.try('cherry-pick', sha)).code === 0) return { ok: true, files: [] };
    return { ok: false, files: await this.conflicted() };
  }

  /** Yarım kalan merge ya da cherry-pick'i bırakır ve çalışma alanını temizler. */
  async abortOperation() {
    await this.try('merge', '--abort');
    await this.try('cherry-pick', '--abort');
    await this.discard();
  }

  /**
   * AI'ın çakışma çözümünü denetler: izin verilen dışındaki dosya değişikliklerini geri alır,
   * test olmayan yeni dosyaları siler, çakışma işareti kalan dosyaları bildirir.
   * allowed: çakışan dosyalar. isTest: test dosyası mı?
   */
  async sanitizeResolution(allowed, isTest) {
    const ok = new Set(allowed);
    const reverted = [];
    for (const f of (await this.git('diff', '--name-only', '-z')).split('\0').filter(Boolean)) {
      if (ok.has(f) || isTest(f)) continue;
      await this.git('checkout', '--', f); reverted.push(f);
    }
    for (const f of (await this.git('ls-files', '--others', '--exclude-standard', '-z')).split('\0').filter(Boolean)) {
      if (isTest(f)) continue;
      fs.rmSync(path.join(this.dir, f), { force: true, recursive: true }); reverted.push(f);
    }
    const markers = allowed.filter((f) => {
      const file = path.join(this.dir, f);
      if (!fs.existsSync(file)) return false;
      const text = fs.readFileSync(file, 'utf8');
      return /^<{7}( |$)/m.test(text) && /^>{7}( |$)/m.test(text);
    });
    return { reverted, markers };
  }

  /** Çözülen dosyaları (ve AI'ın yazdığı testleri) işaretler. */
  async markResolved() { await this.git('add', '-A'); }
  concludeMerge() { return this.git('commit', '--no-edit'); }
  async concludePick() { return (await this.try('-c', 'core.editor=true', 'cherry-pick', '--continue')).code === 0; }

  recentSubjects(ref, files, n = 6) { return this.git('log', `-${n}`, '--format=%s', ref, '--', ...files); }

  // ---- paralel çalışma: task başına git worktree ----

  worktreeAdd(dir, ref, branch) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    return this.git('worktree', 'add', ...(branch ? ['-B', branch] : ['--detach']), dir, ref);
  }
  async worktreeRemove(dir) {
    await this.try('worktree', 'remove', '--force', dir);
    fs.rmSync(dir, { recursive: true, force: true });
    await this.try('worktree', 'prune');
  }
  async currentBranch() { return (await this.try('symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim(); }

  /** Ana branch'i günlük branch'e alır. Çakışırsa geri sarar ve false döner. */
  async mergeMain() {
    const r = await this.try('merge', '--no-edit', `origin/${this.main}`);
    if (r.code === 0) return true;
    await this.try('merge', '--abort');
    return false;
  }

  push(branch) { return this.git('push', 'origin', `HEAD:refs/heads/${branch}`); }

  async deleteDaily(branch) {
    await this.fetch();
    await this.git('checkout', '--detach', `origin/${this.main}`);
    await this.try('branch', '-D', branch);
    if (await this.remoteHas(branch)) await this.git('push', 'origin', '--delete', branch);
  }
}
