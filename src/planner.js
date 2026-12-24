import { localDate, localTime } from './util.js';
import { BLOCKED } from './trackers/common.js';

export const isBlocked = (card) => card.labels.some((l) => l.name.toLowerCase() === BLOCKED);

export function mergeDue(project, state, now) {
  return project.merge.mode !== 'off' && !!state.daily && !state.pendingMr
    && localTime(now) >= project.merge.at && state.lastMergeDate !== localDate(now);
}

export const frozen = (project, now) => project.merge.mode !== 'off' && localTime(now) >= project.merge.freezeAt;

/**
 * Panonun şu anki hâline bakıp yapılacak TEK işi seçer. Yan etkisi yoktur.
 * board: sütun anahtarı → kartlar (sıralı). state.cards: sistemin Todo'dan aldığı kartlar.
 * Sistemin tanımadığı (Todo'dan geçmemiş) kartlara dokunulmaz.
 */
export function nextAction({ project, state, board, now, answered = new Set() }) {
  const known = (key) => board[key].filter((c) => state.cards[c.id] && !isBlocked(c));
  const st = (c) => state.cards[c.id];

  const merged = Object.keys(state.cards).find((id) => st({ id }).merged);
  if (merged) return { type: 'release', cardId: merged };
  if (state.pendingMr && !state.mrChecked) return { type: 'check-mr' };
  if (mergeDue(project, state, now)) return { type: 'merge' };

  const canPush = !state.pendingMr;
  if (canPush) {
    const fix = known('fix')[0];
    if (fix) return { type: 'commit', card: fix };
    const test = known('test').find((c) => !st(c).tested && st(c).commits.length);
    if (test) return { type: 'test', card: test };
    const review = known('review')[0];
    if (review) return { type: 'review', card: review };
    const doing = known('doing')[0];
    if (doing) return frozen(project, now) ? analysisWork() : { type: 'develop', card: doing };
  }
  return analysisWork() ?? startNext();

  function analysisWork() {
    const a = known('analyze').find((c) => st(c).status === 'new' || (st(c).status === 'waiting' && answered.has(c.id)));
    if (a) return { type: 'analyze', card: a };
    const t = board.todo.find((c) => state.todoQueue.includes(c.id) && !isBlocked(c));
    return t ? { type: 'pick', card: t } : null;
  }

  function startNext() {
    if (!canPush || frozen(project, now)) return null;
    const ready = known('analyze').find((c) => st(c).status === 'ready');
    return ready ? { type: 'develop', card: ready } : null;
  }
}

/**
 * Paralel çalışma için: aynı anda başlatılabilecek en fazla `limit` işi öncelik sırasıyla seçer. Yan etkisi yoktur.
 * exclude: şu an çalışan task'lar (yeniden seçilmez). busy: bir iş sürüyor mu.
 * release, merge ve MR kontrolü tek başına çalışır: iş sürerken yeni iş başlatılmaz, sürenler bitince sıra bunlara gelir.
 * limit 1 iken ilk eleman nextAction ile aynıdır.
 */
export function nextActions({ project, state, board, now, answered = new Set(), limit = 1, exclude = new Set(), busy = false }) {
  const st = (c) => state.cards[c.id];
  const known = (key) => board[key].filter((c) => st(c) && !isBlocked(c) && !exclude.has(c.id));

  const merged = Object.keys(state.cards).find((id) => st({ id }).merged);
  const exclusive = merged ? { type: 'release', cardId: merged }
    : state.pendingMr && !state.mrChecked ? { type: 'check-mr' }
      : mergeDue(project, state, now) ? { type: 'merge' } : null;
  if (exclusive) return busy ? [] : [exclusive];

  const out = [];
  const add = (type, cards) => { for (const card of cards) if (out.length < limit && !out.some((a) => a.card?.id === card.id)) out.push({ type, card }); };
  const isFrozen = frozen(project, now);
  if (!state.pendingMr) {
    add('commit', known('fix'));
    add('test', known('test').filter((c) => !st(c).tested && st(c).commits.length));
    add('review', known('review'));
    if (!isFrozen) add('develop', known('doing'));
  }
  add('analyze', known('analyze').filter((c) => st(c).status === 'new' || (st(c).status === 'waiting' && answered.has(c.id))));
  add('pick', board.todo.filter((c) => state.todoQueue.includes(c.id) && !isBlocked(c) && !exclude.has(c.id)));
  if (!state.pendingMr && !isFrozen) add('develop', known('analyze').filter((c) => st(c).status === 'ready'));
  return out;
}
