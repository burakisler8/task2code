import fs from 'node:fs';
import path from 'node:path';
import { frozen, nextAction, nextActions } from './planner.js';
import { analyzePrompt, developPrompt, reviewPrompt, resolvePrompt } from './prompts.js';
import { isDue } from './schedule.js';
import { LIST_KEYS } from './config.js';
import { t } from './i18n.js';
import { logEvent, readEvents, readUsage } from './events.js';
import { buildReport } from './report.js';
import { Mutex, localDate, localTime, readJson, tail, writeFileAtomic } from './util.js';

const TEST_FILE = /(^|\/)(tests?|__tests__|__mocks__|specs?|fixtures|e2e)\/|[._-](test|spec)s?\.[^/]+$|(Tests?|Spec|IT)\.(java|kt|cs|scala|swift|php)$|(^|\/)test_[^/]+$/;
export const isTestFile = (f) => TEST_FILE.test(f);

const SECRET = /glpat-[\w-]{20,}|gh[pousr]_\w{36,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|sk-ant-[\w-]{20,}|(?<![\w-])sk-(proj-)?[A-Za-z0-9_-]{32,}|AIza[\w-]{35}|lin_api_\w{30,}|ATATT[\w=-]{30,}|xox[bpa]-[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const SECRET_FILE = /(^|\/)(\.env(\.(?!example|sample|template)[^/]*)?|id_rsa|id_ed25519|[^/]+\.(pfx|p12|jks|keystore))$/;

/** Diff'e yeni eklenen satırlarda anahtar ya da gizli dosya var mı? */
export function findSecret(diff, files, lang = 'tr') {
  const file = files.find((f) => SECRET_FILE.test(f));
  if (file) return t(lang, 'secret.file', { file });
  return diff.split('\n').some((l) => l.startsWith('+') && SECRET.test(l)) ? t(lang, 'secret.value') : null;
}

/** Commit ve MR metinlerinde araç adı ya da imza kalmamasını garanti eder. */
export function cleanTitle(text, fallback = 'Güncelleme') {
  const t = String(text ?? '').split(/\r?\n/)[0]
    .replace(/co-authored-by:?.*|generated with.*/gi, '').replace(/\b(claude( code)?|anthropic|openai|chatgpt|codex|gemini)\b/gi, '')
    .replace(/^\s*\[[^\]]*\]\s*/, '').replace(/^[\s:;,.-]+/, '').replace(/\s+/g, ' ').trim().slice(0, 90);
  return t || fallback;
}

class LimitError extends Error {}
const MAX_CONFLICT_FILES = 12;

export class Engine {
  /** notifier: (metin) → bildirim gönderir (isteğe bağlı). capture: ekran görüntüsü alır (isteğe bağlı). */
  constructor({ project, tracker, git, host, runAi, runTests, log, dir, now = () => new Date(), notifier = null, capture = null }) {
    Object.assign(this, { project, tracker, git, host, runAi, runTests, log, dir, now, notifier, capture });
    this.parallel = project.parallel ?? 1;
    this.mutex = new Mutex();        // ortak depoyu (günlük branch, test, merge) paralel çalışmada korur
    this.previewLock = new Mutex();  // tek uygulama portu: aynı anda tek ekran görüntüsü
    this.wsGits = new Map();
    this.stateFile = path.join(dir, 'state.json');
    this.historyFile = path.join(dir, 'history.json');
    this.state = { cards: {}, todoQueue: [], daily: null, pendingMr: null, lastMergeDate: null, lastTodoCheck: null, activeCard: null, ...readJson(this.stateFile, {}) };
    this.state.mrChecked = false;
  }

  /** Task'ın çalışma klasörü: sırayla çalışırken ortak klasör, paralelken task'a özel git worktree. */
  wsDir(card) { return path.join(this.dir, 'ws', this.ticket(card)); }
  gitFor(card) {
    if (this.parallel < 2) return this.git;
    const dir = this.wsDir(card);
    if (!this.wsGits.has(dir)) this.wsGits.set(dir, this.git.child(dir));
    return this.wsGits.get(dir);
  }

  save() { writeFileAtomic(this.stateFile, JSON.stringify(this.state, null, 2)); }
  /** Botun yazdığı metinleri projenin dilinde getirir. */
  tr(key, vars) { return t(this.project.lang, key, vars); }

  /** Olayı kaydeder; projede bildirim açıksa ilgili olaylar webhook'a da gider. */
  async event(type, data = {}) {
    logEvent(this.dir, { type, project: this.project.id, ...data });
    const n = this.project.notify;
    if (!this.notifier || !n || !(n.on ?? ['blocked', 'merged']).includes(type)) return;
    await this.notifier(`[${this.project.id}] ${data.ticket ?? ''} ${this.tr(`event.${type}`, { detail: data.detail ?? '' })}`.replace(/\s+/g, ' ').trim());
  }

  /** Projenin elle yazılan notları (notlar.md): her istemde veri olarak verilir. */
  notes() {
    const f = path.join(this.dir, 'notlar.md');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').slice(-4000).trim() : '';
  }

  /** Ayarlanan saatten sonra, günde bir kez özet gönderir. */
  async maybeReport() {
    const n = this.project.notify;
    if (!this.notifier || !n?.reportAt || localTime(this.now()) < n.reportAt || this.state.lastReportDate === localDate(this.now())) return;
    this.state.lastReportDate = localDate(this.now());
    this.save();
    await this.notifier(buildReport({ project: this.project, events: readEvents(this.dir), usage: readUsage(this.dir), state: this.state, now: this.now() }));
  }
  /** Kartın bilet kodu: takipçinin kendi anahtarı (PROJ-12) varsa o, yoksa `ön ek-numara`. */
  ticket(card) { return card.key ?? `${this.project.ticketPrefix}-${card.idShort}`; }
  cardDir(card) { return path.join(this.dir, 'cards', this.ticket(card)); }
  analysisFile(card) { return path.join(this.cardDir(card), `${this.ticket(card)}.md`); }
  readAnalysis(card) { const f = this.analysisFile(card); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; }

  async loadBoard() {
    const lists = await this.tracker.lists();
    this.listIds = {};
    for (const key of LIST_KEYS) {
      const found = lists.find((l) => l.name.trim().toLocaleLowerCase('tr') === this.project.lists[key].trim().toLocaleLowerCase('tr'));
      if (!found) throw new Error(`Takip sisteminde "${this.project.lists[key]}" sütunu (durumu) yok (node src/cli.js pano-kur ${this.project.id})`);
      this.listIds[key] = found.id;
    }
    // Biten ve bekleyen işler sonsuza kadar birikebilir; bazı sistemlerde bunlar hiç çekilmez.
    const cards = await this.tracker.cards({ skip: [this.listIds.backlog, this.listIds.release] });
    const label = this.project.cardLabel?.toLowerCase();
    const mine = cards.filter((c) => !label || c.labels.some((l) => l.name.toLowerCase() === label)).sort((a, b) => a.pos - b.pos);
    this.board = Object.fromEntries(LIST_KEYS.map((k) => [k, mine.filter((c) => c.idList === this.listIds[k])]));
    this.cardsById = new Map(mine.map((c) => [c.id, c]));
  }

  async findAnswered() {
    const answered = new Set();
    for (const c of this.board.analyze) {
      const s = this.state.cards[c.id];
      if (s?.status !== 'waiting') continue;
      if ((await this.tracker.humanComments(c.id)).some((x) => x.date > s.askedAt)) answered.add(c.id);
    }
    return answered;
  }

  todoDue() { return isDue(this.project.todoCheck, this.now(), this.state.lastTodoCheck && new Date(this.state.lastTodoCheck)); }
  queueTodo() { this.state.todoQueue = this.board.todo.map((c) => c.id); }

  /** Deneme modu: hiçbir şey yazmadan sıradaki işi söyler. */
  async preview() {
    await this.loadBoard();
    if (this.todoDue()) this.queueTodo();
    const action = nextAction({ project: this.project, state: this.state, board: this.board, now: this.now(), answered: await this.findAnswered() });
    return { counts: Object.fromEntries(LIST_KEYS.map((k) => [k, this.board[k].length])), action, frozen: frozen(this.project, this.now()) };
  }

  /** Yapılacak iş kalmayana kadar sırayla ilerler. */
  async tick() {
    if (this.parallel > 1) return this.tickParallel();
    await this.maybeReport().catch((e) => this.log(`Rapor gönderilemedi: ${e.message}`));
    for (let step = 0; step < 200; step++) {
      await this.loadBoard();
      if (this.todoDue()) {
        this.queueTodo();
        this.state.lastTodoCheck = this.now().toISOString();
        this.save();
        this.log(`Todo kontrol edildi: ${this.state.todoQueue.length} kart`);
      }
      const action = nextAction({ project: this.project, state: this.state, board: this.board, now: this.now(), answered: await this.findAnswered() });
      if (!action) return;
      this.log(`→ ${action.type}${action.card ? ` ${this.ticket(action.card)}` : ''}`);
      try {
        await this.perform(action);
        if (action.card && this.state.cards[action.card.id]) this.state.cards[action.card.id].errors = 0;
        this.save();
      } catch (e) {
        await this.failed(action, e);
        this.save();
        if (e instanceof LimitError) throw e;
        return; // Aynı hatayı döngüde tekrarlama, sonraki turda yeniden denenir.
      }
    }
  }

  /**
   * Paralel tur: en fazla `parallel` task aynı anda ilerler. Bir iş bitince boşalan yer hemen yenisine verilir.
   * Merge, Release ve MR kontrolü tek başına çalışır: önce sürenler bitirilir.
   * Hata veren task bu turda yeniden denenmez (sonraki turda denenir).
   */
  async tickParallel() {
    await this.maybeReport().catch((e) => this.log(`Rapor gönderilemedi: ${e.message}`));
    const running = new Map(), failedNow = new Set();
    let limit = null;
    const start = (action) => {
      const key = action.card?.id ?? action.cardId ?? action.type;
      this.log(`→ ${action.type}${action.card ? ` ${this.ticket(action.card)}` : ''}`);
      const job = (async () => {
        try {
          await this.perform(action);
          if (action.card && this.state.cards[action.card.id]) this.state.cards[action.card.id].errors = 0;
        } catch (e) {
          if (action.card) failedNow.add(action.card.id);
          await this.failed(action, e);
          if (e instanceof LimitError) limit = e;
        } finally { running.delete(key); this.save(); }
      })();
      running.set(key, job);
    };
    for (let guard = 0; guard < 400; guard++) {
      if (!limit && running.size < this.parallel) {
        await this.loadBoard();
        if (this.todoDue()) {
          this.queueTodo();
          this.state.lastTodoCheck = this.now().toISOString();
          this.save();
          this.log(`Todo kontrol edildi: ${this.state.todoQueue.length} kart`);
        }
        const exclude = new Set([...running.keys(), ...failedNow]);
        const actions = nextActions({ project: this.project, state: this.state, board: this.board, now: this.now(), answered: await this.findAnswered(), limit: this.parallel - running.size, exclude, busy: running.size > 0 });
        for (const a of actions) start(a);
      }
      if (!running.size) break;
      await Promise.race(running.values());
    }
    if (limit) throw limit;
  }

  async failed(action, e) {
    this.log(`HATA (${action.type}): ${e.message}`);
    const s = action.card && this.state.cards[action.card.id];
    if (e instanceof LimitError || !s) return;
    s.errors = (s.errors ?? 0) + 1;
    if (s.errors >= 3) await this.block(action.card, `${this.tr('failed.step', { step: action.type })}\n\n\`\`\`\n${e.message.slice(0, 800)}\n\`\`\``);
  }

  perform(action) {
    switch (action.type) {
      case 'pick': return this.pick(action.card);
      case 'analyze': return this.analyze(action.card);
      case 'develop': return this.develop(action.card);
      case 'review': return this.review(action.card);
      case 'commit': return this.commit(action.card);
      case 'test': return this.test(action.card);
      case 'merge': return this.merge();
      case 'check-mr': return this.checkMr();
      case 'release': return this.release(action.cardId);
      default: throw new Error(`bilinmeyen adım: ${action.type}`);
    }
  }

  // ---- yardımcılar ----

  move(card, key) { return this.tracker.move(card.id, this.listIds[key]); }

  async mention(card) {
    const s = this.state.cards[card.id];
    if (s && s.creator === undefined) s.creator = await this.tracker.creatorUsername(card.id);
    const user = s?.creator ?? this.project.mention;
    return user ? `${this.tracker.mention(user)} ` : '';
  }

  async block(card, reason) {
    const s = this.state.cards[card.id];
    if (this.parallel > 1) await this.shelveCard(card);
    else if (this.state.activeCard === card.id) await this.putAway();
    Object.assign(s, { reviewRounds: 0, testFails: 0, errors: 0, feedback: s.feedback ?? null, tested: false });
    await this.tracker.setBlocked(card.id);
    if (s.status === 'ready' && this.board.analyze.every((c) => c.id !== card.id)) await this.move(card, 'doing');
    await this.tracker.comment(card.id, this.tr('block.body', { mention: await this.mention(card), reason }));
    this.log(`${this.ticket(card)} durduruldu`);
    await this.event('blocked', { ticket: this.ticket(card), detail: reason.split('\n')[0].slice(0, 160) });
  }

  async ask(card, questions, comments) {
    const s = this.state.cards[card.id];
    const body = questions.map((q, i) => [`**${i + 1}. ${q.question}**`, ...(q.options ?? []).map((o, j) => `   ${String.fromCharCode(65 + j)}) ${o}`), `   ${this.tr('ask.rec')}: ${q.recommendation}`].join('\n')).join('\n\n');
    await this.tracker.comment(card.id, this.tr('ask.intro', { mention: await this.mention(card), body }));
    await this.event('asked', { ticket: this.ticket(card) });
    // Gördüğümüz son yorumdan sonrası cevap sayılır; analiz sürerken yazılan yorum da kaçmaz.
    Object.assign(s, { status: 'waiting', askedAt: comments.at(-1)?.date ?? '' });
  }

  async context(card, { attachments = false } = {}) {
    const dir = path.join(this.cardDir(card), 'ek');
    const [comments, checklists] = await Promise.all([this.tracker.humanComments(card.id), this.tracker.checklists(card.id)]);
    let files = [], links = [];
    if (attachments) {
      fs.rmSync(dir, { recursive: true, force: true });
      ({ saved: files, links } = await this.tracker.downloadAttachments(card.id, dir));
    } else if (fs.existsSync(dir)) files = fs.readdirSync(dir).map((f) => path.join(dir, f));
    return { card, ticket: this.ticket(card), comments, checklists, files, links, analysis: this.readAnalysis(card), testCommand: this.project.commands.test, lang: this.project.lang, notes: this.notes() };
  }

  async ai(stage, card, prompt) {
    fs.mkdirSync(this.cardDir(card), { recursive: true });
    const started = Date.now();
    const r = await this.runAi(stage, { project: this.project, cwd: this.gitFor(card).dir, prompt, addDir: this.cardDir(card), tmpDir: path.join(this.dir, 'tmp') });
    this.logUsage(this.ticket(card), stage, r, started);
    if (r.kind === 'limit') throw new LimitError(`kullanım sınırı: ${r.message}`);
    if (r.kind === 'budget') { await this.block(card, this.tr('budget', { stage })); return null; }
    if (r.kind !== 'ok') throw new Error(r.message);
    return r.data;
  }

  logUsage(ticket, stage, r, started) {
    fs.appendFileSync(path.join(this.dir, 'kullanim.jsonl'), JSON.stringify({ at: new Date().toISOString(), ticket, stage, kind: r.kind, usd: r.cost, seconds: Math.round((Date.now() - started) / 1000), provider: this.project.ai[stage].provider, tokens: r.usage ?? null }) + '\n');
  }

  /** Commit edilmemiş işi sahibi olan kartın rafına kaldırır. */
  async putAway() {
    if (this.parallel > 1) return; // paralelken ortak klasörde task işi durmaz
    const s = this.state.cards[this.state.activeCard];
    if (await this.git.dirty()) {
      if (!s) throw new Error(`${this.git.dir} içinde sahibi bilinmeyen değişiklik var; elle kontrol et`);
      s.shelf = await this.git.shelve(s.ticket);
    }
    this.state.activeCard = null;
    this.save();
  }

  /** Task'ın commit edilmemiş işini rafa kaldırır (paralelken kendi worktree'sinde). */
  async shelveCard(card) {
    if (this.parallel < 2) return this.putAway();
    const git = this.gitFor(card), s = this.state.cards[card.id];
    if (fs.existsSync(this.wsDir(card)) && await git.dirty()) s.shelf = await git.shelve(s.ticket);
  }

  /** Günlük branch elle merge edildiyse durumu toparlar; dünden kalan boş branch'i kapatır. (fetch sonrası çağrılır) */
  async refreshDaily() {
    if (!this.state.daily) return;
    const { branch, date } = this.state.daily;
    const withCommits = Object.entries(this.state.cards).filter(([, s]) => s.commits.length);
    if (await this.git.isAncestor(branch, `origin/${this.project.mainBranch}`)) {
      if (withCommits.length) {
        const inTest = new Set(this.board.test.map((c) => c.id));
        const done = withCommits.filter(([id, s]) => s.tested && inTest.has(id)).map(([id]) => id);
        const commits = Object.fromEntries(done.map((id) => [id, [...this.state.cards[id].commits]]));
        for (const [, s] of withCommits) s.commits = [];
        await this.finishMerge(done, this.host.commitsUrl(this.project.mainBranch), commits);
      } else if (date !== localDate(this.now())) {
        this.state.daily = null;
        await this.git.deleteDaily(branch);
      }
    } else if (!await this.git.remoteHas(branch)) {
      throw new Error(`${branch} uzak depoda yok ama ${this.project.mainBranch} içinde de görünmüyor. Bilerek sildiysen ${this.stateFile} içindeki "daily" alanını null yap.`);
    }
  }

  /** Günlük branch'i açar ve çalışma alanını bu kartın işiyle hazırlar. */
  async prepare(card) {
    if (this.parallel > 1) return this.prepareParallel(card);
    const s = this.state.cards[card.id];
    await this.git.ensureClone();
    if (this.state.activeCard === card.id && await this.git.dirty()) return;
    if (this.state.activeCard !== card.id) await this.putAway();
    await this.git.fetch();
    await this.refreshDaily();
    if (!this.state.daily) {
      const branch = await this.git.createDaily(`${this.project.branchPrefix}${localDate(this.now())}`);
      this.state.daily = { branch, date: localDate(this.now()), ready: false };
      this.log(`Günlük branch açıldı: ${branch}`);
      this.save();
    } else await this.git.syncDaily(this.state.daily.branch);
    if (!this.state.daily.ready) {
      if (this.project.commands.setup) {
        const r = await this.runTests(this.project.commands.setup);
        // Kurulumun ürettiği takip dışı dosyalar hiçbir kartın commit'ine girmesin.
        await this.git.discard();
        if (r.code !== 0) throw new Error(`kurulum komutu başarısız:\n${tail(r.stdout + r.stderr, 15)}`);
      }
      this.state.daily.ready = true;
    }
    this.state.activeCard = card.id;
    if (s.shelf) {
      if (!await this.git.unshelve(s.shelf)) this.log(`${s.ticket}: raftaki eski çalışma yeni koda uymadı, baştan yapılacak`);
      s.shelf = null;
    }
    this.save();
  }

  /** Ortak depoyu ve günlük branch'i hazırlar. Yalnızca kilit altında çağrılır. */
  async syncShared() {
    await this.git.ensureClone();
    await this.git.fetch();
    await this.refreshDaily();
    if (!this.state.daily) {
      const branch = await this.git.createDaily(`${this.project.branchPrefix}${localDate(this.now())}`);
      this.state.daily = { branch, date: localDate(this.now()), ready: false };
      this.log(`Günlük branch açıldı: ${branch}`);
    } else await this.git.syncDaily(this.state.daily.branch);
    if (!this.state.daily.ready) {
      // Testler ortak klasörde koşar; bağımlılıklar orada da kurulu olmalı.
      if (this.project.commands.setup) {
        const r = await this.runTests(this.project.commands.setup);
        await this.git.discard();
        if (r.code !== 0) throw new Error(`kurulum komutu başarısız:\n${tail(r.stdout + r.stderr, 15)}`);
      }
      this.state.daily.ready = true;
    }
    this.save();
  }

  /**
   * Paralel çalışma: task'a özel worktree'yi hazırlar. write=false salt okuma (analiz) içindir.
   * Task dalı günlük branch'in ucundan açılır; işi bitince cherry-pick ile günlük branch'e girer.
   */
  async workspace(card, { write }) {
    const s = this.state.cards[card.id], git = this.gitFor(card), dir = this.wsDir(card), tb = `task/${s.ticket.toLowerCase()}`;
    await this.mutex.run(async () => {
      await this.syncShared();
      const base = this.state.daily.branch;
      if (!fs.existsSync(dir)) await this.git.worktreeAdd(dir, base, write ? tb : null);
      else if (!await git.dirty()) {
        if (write && await git.currentBranch() !== tb) await git.git('checkout', '-B', tb, base);
        if (!write && await git.currentBranch() === tb) await git.git('checkout', '--detach', base);
      }
    });
    if (write && !s.wsReady) {
      if (this.project.commands.setup) {
        const r = await this.runTests(this.project.commands.setup, git.dir);
        await git.discard();
        if (r.code !== 0) throw new Error(`kurulum komutu başarısız:\n${tail(r.stdout + r.stderr, 15)}`);
      }
      s.wsReady = true;
    }
    return git;
  }

  async prepareParallel(card) {
    const s = this.state.cards[card.id];
    const git = await this.workspace(card, { write: true });
    if (s.shelf) {
      if (!await git.unshelve(s.shelf)) this.log(`${s.ticket}: raftaki eski çalışma yeni koda uymadı, baştan yapılacak`);
      s.shelf = null;
    }
    this.save();
  }

  /** Gece merge'inden önce bütün task klasörlerini boşaltır: bitmemiş iş rafa gider, klasörler silinir. */
  async retireWorkspaces() {
    for (const [id, s] of Object.entries(this.state.cards)) {
      const dir = path.join(this.dir, 'ws', s.ticket);
      if (!fs.existsSync(dir)) continue;
      const git = this.git.child(dir);
      if (await git.dirty()) s.shelf = await git.shelve(s.ticket);
      await this.git.worktreeRemove(dir);
      this.wsGits.delete(dir);
      s.wsReady = false;
      await this.git.try('branch', '-D', `task/${s.ticket.toLowerCase()}`);
    }
    this.save();
  }

  // ---- adımlar ----

  async pick(card) {
    // Daha önce işlenmiş kart Todo'ya geri alındıysa branch'teki commit'leri ve raftaki işi unutulmaz.
    const old = this.state.cards[card.id];
    this.state.cards[card.id] = { ticket: this.ticket(card), name: card.name, status: 'new', commits: old?.commits ?? [], shelf: old?.shelf ?? null, reviewRounds: 0, testFails: 0, errors: 0, tested: false, feedback: null };
    this.state.todoQueue = this.state.todoQueue.filter((id) => id !== card.id);
    this.save();
    await this.move(card, 'analyze');
  }

  async analyze(card) {
    const s = this.state.cards[card.id];
    if (this.parallel > 1) {
      await this.shelveCard(card);
      await this.mutex.run(async () => { await this.git.ensureClone(); await this.git.fetch(); });
      await this.workspace(card, { write: false });
    } else {
      await this.git.ensureClone();
      await this.putAway();
      await this.git.fetch();
      await this.git.checkoutForReading(this.state.daily?.branch);
    }
    const ctx = await this.context(card, { attachments: true });
    const r = await this.ai('analyze', card, analyzePrompt({ ...ctx, note: s.feedback }));
    if (!r) return;
    writeFileAtomic(this.analysisFile(card), r.analysis_md.trimEnd() + '\n');
    if (r.questions.length) return this.ask(card, r.questions, ctx.comments);
    s.status = 'ready';
  }

  async develop(card) {
    const s = this.state.cards[card.id];
    await this.prepare(card);
    if (this.board.doing.every((c) => c.id !== card.id)) await this.move(card, 'doing');
    s.tested = false;
    const git = this.gitFor(card);
    const hasWork = await git.dirty();
    // "Önce" görüntüsü yalnızca ilk geliştirmede, task'ın değişikliği henüz yokken alınır.
    if (!hasWork && !s.commits.length && !s.shotsBefore) s.shotsBefore = await this.shoot(card, 'once');
    const ctx = await this.context(card);
    const r = await this.ai('develop', card, developPrompt({ ...ctx, hasWork, committed: s.commits.length > 0, feedback: s.feedback }));
    if (!r) return;
    if (r.status === 'needs_decision' && r.questions.length) {
      await this.shelveCard(card);
      s.feedback = this.tr('decision.needed', { summary: r.summary });
      await this.move(card, 'analyze');
      return this.ask(card, r.questions, ctx.comments);
    }
    if (!await git.dirty()) return this.block(card, this.tr('nochange', { summary: r.summary }));
    Object.assign(s, { title: cleanTitle(r.commit_title, cleanTitle(card.name, this.tr('title.fallback'))), summary: r.summary, feedback: null });
    await this.move(card, 'review');
  }

  async review(card) {
    const s = this.state.cards[card.id];
    await this.prepare(card);
    const git = this.gitFor(card);
    const before = await git.writeTree();
    const diff = await git.stagedDiff();
    if (!diff) return this.move(card, 'doing');
    const r = await this.ai('review', card, reviewPrompt({ ...await this.context(card), diff }));
    if (!r) return;
    // İnceleyen yalnızca test yazabilir; diğer dosyalardaki değişikliği geri alınır.
    const touched = (await git.changedFiles(before, await git.writeTree())).filter((f) => !isTestFile(f));
    if (touched.length) { this.log(`${s.ticket}: review test dışı dosyaları değiştirdi, geri alındı: ${touched.join(', ')}`); await git.restoreFiles(before, touched); }
    s.review = r.summary;
    if (r.approved) { s.reviewRounds = 0; return this.move(card, 'fix'); }
    s.reviewRounds++;
    s.feedback = r.issues.join('\n') || r.summary;
    if (s.reviewRounds >= this.project.limits.reviewRounds) return this.block(card, this.tr('review.blocked', { n: s.reviewRounds, issues: s.feedback }));
    await this.move(card, 'doing');
  }

  async commit(card) {
    const s = this.state.cards[card.id];
    await this.prepare(card);
    const git = this.gitFor(card);
    const diff = await git.stagedDiff();
    if (diff) {
      const files = await git.changedFiles('HEAD', await git.writeTree());
      const secret = findSecret(diff, files, this.project.lang);
      if (secret) { s.feedback = this.tr('commit.feedback', { why: secret }); return this.block(card, this.tr('commit.blocked', { why: secret })); }
      // "Sonra" görüntüsü, task'ın değişikliği çalışma alanındayken ama commit'ten önce alınır.
      s.shotsAfter = await this.shoot(card, 'sonra');
      const sha = await git.commit(`[${s.ticket}] ${s.title ?? cleanTitle(card.name, this.tr('title.fallback'))}`);
      if (this.parallel > 1) {
        // Task kendi dalında commit'lendi; şimdi günlük branch'e girer (çakışırsa çözülür).
        const r = await this.mutex.run(() => this.integrate(card, git, sha));
        if (!r.ok) return this.conflictRedo(card, git, sha, r);
        s.commits.push(r.sha);
        if (r.note) s.conflictNote = r.note;
      } else s.commits.push(sha);
      this.save();
    }
    if (!s.commits.length) return this.move(card, 'doing');
    if (this.parallel < 2) await this.git.push(this.state.daily.branch);
    this.state.activeCard = null;
    await this.attachShots(card);
    await this.move(card, 'test');
  }

  async test(card) {
    const s = this.state.cards[card.id];
    // Testler ortak klasörde, günlük branch'in son hâlinde koşar; paralelken kilit altındadır.
    const r = await this.mutex.run(async () => {
      await this.putAway();
      await this.git.syncDaily(this.state.daily.branch);
      const out = await this.runTests(this.project.commands.test);
      await this.git.discard();
      return out;
    });
    if (r.code === 0) {
      Object.assign(s, { tested: true, testFails: 0 });
      await this.tracker.comment(card.id, this.tr('test.passed', { summary: s.summary ?? '' }));
      return;
    }
    s.testFails++;
    const why = r.timedOut ? this.tr('test.timeout') : this.tr('test.code', { code: r.code });
    s.feedback = this.tr('test.feedback', { why, out: tail(r.stdout + '\n' + r.stderr, 80) });
    await this.event('test_failed', { ticket: s.ticket });
    if (s.testFails >= this.project.limits.testFails) return this.block(card, this.tr('test.blocked', { n: s.testFails, out: tail(r.stdout + '\n' + r.stderr, 20).slice(-3000) }));
    await this.tracker.comment(card.id, this.tr('test.retry', { out: tail(r.stdout + '\n' + r.stderr, 15).slice(-2000) }));
    await this.move(card, 'doing');
  }

  // ---- ekran görüntüsü (isteğe bağlı) ----

  /** Ayarlıysa uygulamanın ekran görüntüsünü alır. Başarısızlık hiçbir zaman işi durdurmaz. */
  async shoot(card, stage) {
    if (!this.capture) return [];
    try { return await this.previewLock.run(() => this.capture({ stage, ticket: this.ticket(card), dir: path.join(this.cardDir(card), 'ekran'), repoDir: this.gitFor(card).dir })); }
    catch (e) { this.log(`${this.ticket(card)}: ekran görüntüsü alınamadı: ${e.message}`); return []; }
  }

  /** Önce/sonra görüntülerini task'a ekler; takip sistemi dosya yüklemeyi desteklemiyorsa yerini yazar. */
  async attachShots(card) {
    const s = this.state.cards[card.id];
    const files = [...(s.shotsBefore ?? []), ...(s.shotsAfter ?? [])];
    s.shotsBefore = s.shotsAfter = null;
    if (!files.length) return;
    try {
      if (!this.tracker.attachFile) return await this.tracker.comment(card.id, this.tr('shots.local', { dir: path.dirname(files[0]) }));
      for (const f of files) await this.tracker.attachFile(card.id, f, path.basename(f));
      await this.tracker.comment(card.id, this.tr('shots.comment', { names: files.map((f) => path.basename(f)).join(', ') }));
    } catch (e) { this.log(`${s.ticket}: görüntüler eklenemedi: ${e.message}`); }
  }

  // ---- geri alma ----

  /** Merge edilmiş bir task'ın commit'lerini geri alan bir MR açar (merge etmez; insan onaylar). */
  async revertTask(ticket) {
    const h = readJson(this.historyFile, {})[ticket];
    if (!h) throw new Error(`${ticket} için merge geçmişi yok (yalnızca bu sistemin merge ettiği task'lar geri alınabilir)`);
    if (!h.commits?.length) throw new Error(`${ticket} için kayıtlı commit yok`);
    await this.git.ensureClone();
    await this.putAway();
    await this.git.fetch();
    const branch = `revert/${ticket.toLowerCase()}-${localDate(this.now())}`;
    if (!await this.git.revertBranch(branch, h.commits, this.tr('revert.title', { ticket, name: cleanTitle(h.name, ticket) }))) {
      throw new Error(`${ticket} geri alınamadı: commit'ler ${this.project.mainBranch} içinde bulunamadı, çakışıyor ya da değişiklik oluşmadı (merge sunucuda squash ile yapıldıysa geri alma elle yapılmalı)`);
    }
    await this.git.push(branch);
    const mr = await this.host.openMr({ source: branch, target: this.project.mainBranch, title: this.tr('revert.title', { ticket, name: cleanTitle(h.name, ticket) }), description: `${ticket}: ${h.url}` });
    await this.git.git('checkout', '--detach', `origin/${this.project.mainBranch}`);
    await this.tracker.comment(h.id, this.tr('revert.comment', { url: mr.url })).catch((e) => this.log(`Yorum yazılamadı: ${e.message}`));
    await this.event('reverted', { ticket, detail: mr.url });
    return mr;
  }

  // ---- çakışma çözümü ----

  /** Çakışma çözücüye anlatılacak: günlük branch'teki task'lar. */
  taskInfo() {
    return Object.values(this.state.cards).filter((c) => c.commits?.length).map((c) => ({ ticket: c.ticket, title: c.title, summary: c.summary }));
  }

  /**
   * Yarım kalmış bir merge ya da cherry-pick'teki çakışmayı AI ile çözdürür ve DENETLER.
   * Çözümü commit'lemez; sonucu { ok, summary } ya da { ok:false, reason } olarak verir. Başarısızlıkta çağıran işlemi bırakır.
   * Denetimler: çakışan dosyalar dışındaki değişiklikler geri alınır, çakışma işareti kalmamalı, anahtar taraması.
   */
  async resolveConflicts({ git, files, ticket, where, tasks }) {
    if (this.project.merge.conflicts !== 'ai') return { ok: false, reason: this.tr('conflict.manual', { files: files.join(', ') }) };
    if (files.length > MAX_CONFLICT_FILES) return { ok: false, reason: this.tr('conflict.many', { n: files.length }) };
    const prompt = resolvePrompt({
      lang: this.project.lang, where, files, tasks, notes: this.notes(), testCommand: this.project.commands.test,
      mainLog: await git.recentSubjects(`origin/${this.project.mainBranch}`, files).catch(() => ''),
    });
    const started = Date.now();
    const dir = path.join(this.dir, 'cards', ticket);
    fs.mkdirSync(dir, { recursive: true });
    const r = await this.runAi('resolve', { project: this.project, cwd: git.dir, prompt, addDir: dir, tmpDir: path.join(this.dir, 'tmp') });
    this.logUsage(ticket, 'resolve', r, started);
    if (r.kind === 'limit') throw new LimitError(`kullanım sınırı: ${r.message}`);
    if (r.kind !== 'ok') return { ok: false, reason: this.tr('conflict.aiFailed', { msg: r.message ?? r.kind }) };
    if (!r.data.resolved) return { ok: false, reason: this.tr('conflict.unsure', { summary: r.data.summary }) };
    const check = await git.sanitizeResolution(files, isTestFile);
    if (check.reverted.length) this.log(`${ticket}: çakışma çözümü izin dışı dosyalara dokundu, geri alındı: ${check.reverted.join(', ')}`);
    if (check.markers.length) return { ok: false, reason: this.tr('conflict.markers', { files: check.markers.join(', ') }) };
    const added = files.flatMap((f) => (fs.existsSync(path.join(git.dir, f)) ? fs.readFileSync(path.join(git.dir, f), 'utf8').split('\n').map((l) => `+${l}`) : []));
    const secret = findSecret(added.join('\n'), [], this.project.lang);
    if (secret) return { ok: false, reason: this.tr('conflict.secret', { why: secret }) };
    return { ok: true, summary: r.data.summary };
  }

  /** Çözülen çakışmayı işler: merge ise merge commit'i, cherry-pick ise devam eder. */
  async concludeResolution(git, kind) {
    await git.markResolved();
    if ((await git.conflicted()).length) return false;
    if (kind === 'merge') { await git.concludeMerge(); return true; }
    return git.concludePick();
  }

  /**
   * Paralel çalışma: task'ın commit'ini günlük branch'e alır (kilit altında çağrılır).
   * Çakışırsa AI çözer; çözülemezse işlemi bırakır ve { ok:false } döner.
   */
  async integrate(card, git, sha) {
    const s = this.state.cards[card.id], branch = this.state.daily.branch;
    await this.git.syncDaily(branch);
    await git.git('checkout', '--detach', await this.git.head());
    const pick = await git.cherryPick(sha);
    let note = null;
    if (!pick.ok) {
      const res = pick.files.length
        ? await this.resolveConflicts({ git, files: pick.files, ticket: s.ticket, where: `${s.ticket} → ${branch}`, tasks: this.taskInfo() })
        : { ok: false, reason: this.tr('conflict.empty') };
      if (!res.ok || !await this.concludeResolution(git, 'pick')) {
        await git.abortOperation();
        return { ok: false, files: pick.files, reason: res.reason ?? this.tr('conflict.manual', { files: pick.files.join(', ') }) };
      }
      note = res.summary;
      await this.event('conflict_resolved', { ticket: s.ticket, detail: pick.files.join(', ') });
    }
    const merged = await git.head();
    await this.git.git('merge', '--ff-only', merged);
    await this.git.push(branch);
    await git.git('checkout', '-B', `task/${s.ticket.toLowerCase()}`, merged);
    return { ok: true, sha: merged, note };
  }

  /**
   * Entegrasyon çözülemediyse: task'ın işi bir yama olarak saklanır, çalışma klasörü günlük branch'in
   * güncel hâline döner ve task, yamayı da görerek yeniden yapılmak üzere Doing'e alınır. 2 kez olursa durur.
   */
  async conflictRedo(card, git, sha, r) {
    const s = this.state.cards[card.id];
    s.conflicts = (s.conflicts ?? 0) + 1;
    fs.mkdirSync(this.cardDir(card), { recursive: true });
    const patch = path.join(this.cardDir(card), 'onceki-degisiklik.patch');
    fs.writeFileSync(patch, await git.git('show', '--no-color', sha));
    await git.git('checkout', '-B', `task/${s.ticket.toLowerCase()}`, this.state.daily.branch);
    if (s.conflicts > 2) return this.block(card, this.tr('conflict.blocked', { files: r.files.join(', '), reason: r.reason }));
    s.feedback = this.tr('conflict.redo', { files: r.files.join(', '), patch, reason: r.reason });
    await this.event('conflict', { ticket: s.ticket, detail: r.files.join(', ') });
    await this.move(card, 'doing');
  }

  // ---- gece merge'i ----

  async merge() {
    this.state.lastMergeDate = localDate(this.now()); // Başarısız olursa bu gece tekrar denenmez.
    this.save();
    const { branch } = this.state.daily;
    const inTest = new Set(this.board.test.map((c) => c.id));
    const withCommits = Object.entries(this.state.cards).filter(([, s]) => s.commits.length);
    const good = withCommits.filter(([id, s]) => s.tested && inTest.has(id) && !this.cardsById.get(id).labels.some((l) => l.name.toLowerCase() === 'blocked'));
    const bad = withCommits.filter((e) => !good.includes(e));
    if (!good.length) return this.log('Merge edilecek testi geçmiş kart yok');

    const notify = async (reason) => {
      this.log(`Merge yapılmadı: ${reason}`);
      for (const [id] of good) await this.tracker.comment(id, this.tr('merge.notify', { mention: await this.mention({ id }), main: this.project.mainBranch, reason }));
    };
    const undo = async (reason) => { await this.git.discard(); await this.git.git('reset', '--hard', `origin/${branch}`); await notify(reason); };

    await this.retireWorkspaces();
    await this.putAway();
    await this.git.fetch();
    await this.refreshDaily();
    if (this.state.daily?.branch !== branch) return; // Elle merge edilmiş.
    await this.git.syncDaily(branch);

    // Hazır olmayan kartların commit'lerini çıkar, işlerini rafta sakla.
    const shelves = [];
    for (const [, s] of bad.reverse()) {
      if (s.shelf) { // Yarım kalmış ek değişiklik varsa aynı rafa girsin.
        if (await this.git.unshelve(s.shelf) && await this.git.dirty()) s.wip = await this.git.commit(this.tr('merge.wip', { ticket: s.ticket }));
      }
      const before = await this.git.git('rev-parse', 'HEAD^{tree}');
      for (const sha of [...s.commits, ...(s.wip ? [s.wip] : [])].reverse()) {
        if (!await this.git.revert(sha, this.tr('merge.revert', { ticket: s.ticket, title: s.title ?? this.tr('merge.unfinished') }))) {
          for (const [, x] of bad) delete x.wip;
          return undo(this.tr('merge.notReady', { ticket: s.ticket }));
        }
      }
      delete s.wip;
      shelves.push([s, await this.git.commitTree(before, await this.git.head(), s.ticket)]);
    }

    let resolved = null;
    const merged = await this.git.beginMergeMain();
    if (!merged.ok) {
      const why = this.tr('merge.conflict', { main: this.project.mainBranch });
      if (!merged.files.length) { await this.git.abortOperation(); return undo(why); }
      const res = await this.resolveConflicts({ git: this.git, files: merged.files, ticket: 'MERGE', where: `${branch} ← origin/${this.project.mainBranch}`, tasks: this.taskInfo() });
      if (!res.ok || !await this.concludeResolution(this.git, 'merge')) { await this.git.abortOperation(); return undo(`${why}\n\n${res.reason ?? ''}`.trim()); }
      resolved = { summary: res.summary, files: merged.files };
      await this.event('conflict_resolved', { ticket: 'MERGE', detail: merged.files.join(', ') });
    }
    const r = await this.runTests(this.project.commands.test);
    await this.git.discard();
    if (r.code !== 0) return undo(this.tr('merge.tests', { out: tail(r.stdout + '\n' + r.stderr, 15).slice(-2000) }));

    await this.git.push(branch);
    const sha = await this.git.head();
    for (const [s, shelf] of shelves) { await this.git.saveShelf(s.ticket, shelf); Object.assign(s, { shelf, commits: [], tested: false }); }
    this.save();
    for (const [id] of bad) if (inTest.has(id)) await this.move({ id }, 'doing');

    const mr = await this.host.openMr({
      source: branch, target: this.project.mainBranch, title: this.tr('mr.title', { date: localDate(this.now()) }),
      description: good.map(([id, s]) => `- [${s.ticket}] ${s.title} (${this.cardsById.get(id).url})`).join('\n')
        + (resolved ? `\n\n${this.tr('mr.conflict', { files: resolved.files.join(', '), summary: resolved.summary })}` : ''),
    });
    // AI'ın çözdüğü çakışma otomatik merge edilmez: bir insan MR'da çözümü görüp onaylar.
    if (this.project.merge.mode === 'approval' || resolved) {
      this.state.pendingMr = { id: mr.id, url: mr.url, cards: good.map(([id]) => id) };
      for (const [id] of good) await this.tracker.comment(id, this.tr(resolved ? 'merge.pendingResolved' : 'merge.pending', { url: mr.url }));
      return;
    }
    // Yetki hatası gibi durumlar da yalnızca loga değil kartlara yazılsın.
    const result = await this.host.mergeWhenReady(mr.id, sha, this.project.merge.waitMinutes)
      .catch((e) => ({ ok: false, reason: this.tr('merge.error', { msg: e.message }) }));
    if (!result.ok) return notify(`${result.reason}\n${mr.url}`);
    await this.finishMerge(good.map(([id]) => id), mr.url);
  }

  async checkMr() {
    this.state.mrChecked = true;
    const { id, url, cards } = this.state.pendingMr;
    const mr = await this.host.mr(id);
    if (mr.state === 'merged') return this.finishMerge(cards, url);
    if (mr.state === 'closed') { this.log(`MR kapatılmış: ${url}`); this.state.pendingMr = null; }
  }

  async finishMerge(cardIds, url, commitsById = {}) {
    const history = readJson(this.historyFile, {});
    for (const id of cardIds) {
      const s = this.state.cards[id];
      // Geri alabilmek için hangi commit'lerin merge edildiği saklanır.
      history[s.ticket] = { id, name: s.name, commits: commitsById[id] ?? s.commits, url, at: this.now().toISOString() };
      Object.assign(s, { merged: url, commits: [] });
    }
    writeFileAtomic(this.historyFile, JSON.stringify(history, null, 2));
    const { branch } = this.state.daily;
    this.state.daily = null;
    this.state.pendingMr = null;
    this.state.activeCard = null;
    this.save(); // Merge oldu; bundan sonraki hata kartların Release'e geçmesini engellememeli.
    this.log(`${branch} → ${this.project.mainBranch} merge edildi: ${url}`);
    for (const id of cardIds) await this.event('merged', { ticket: this.state.cards[id].ticket, detail: url });
    await this.git.deleteDaily(branch);
  }

  async release(cardId) {
    const s = this.state.cards[cardId];
    if (this.cardsById.has(cardId)) {
      await this.move({ id: cardId }, 'release');
      await this.tracker.comment(cardId, this.tr('release.comment', { main: this.project.mainBranch, url: s.merged }));
      await this.event('released', { ticket: s.ticket });
    }
    delete this.state.cards[cardId];
  }
}
