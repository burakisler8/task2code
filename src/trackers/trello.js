import fs from 'node:fs';
import { MARKER, BLOCKED, apiRequest, saveAttachments } from './common.js';

export const boardShortLink = (url) => /trello\.com\/b\/([A-Za-z0-9]+)/.exec(url ?? '')?.[1] ?? null;

/**
 * Trello REST istemcisi, tek bir panoya bağlıdır. Anahtarlar URL'ye değil başlığa yazılır; böylece loglara düşmez.
 * Kartın `idShort` değeri bilet numarasıdır; Trello'da hazır bir kart anahtarı yoktur, ön ek ayarda verilir.
 */
export class Trello {
  constructor({ board }, { key = process.env.TRELLO_API_KEY, token = process.env.TRELLO_TOKEN, base = 'https://api.trello.com/1', fetchImpl = fetch } = {}) {
    if (!key || !token) throw new Error('TRELLO_API_KEY ve TRELLO_TOKEN ortam değişkenleri tanımlı değil (docs/saglayicilar.md: Trello)');
    this.boardId = boardShortLink(board) ?? board;
    this.auth = `OAuth oauth_consumer_key="${key}", oauth_token="${token}"`;
    this.base = base;
    this.fetch = fetchImpl;
  }

  request(method, url, body) {
    return apiRequest(this.fetch, 'Trello', method, this.base + url, { headers: { Authorization: this.auth }, body });
  }

  async check() { return { ok: true, detail: `@${(await this.request('GET', '/members/me?fields=username')).username}` }; }
  mention(user) { return `@${user}`; }

  /** Derin denetim: panoya yazma yetkisi ve üyelik. Her madde { ok, name, detail }. */
  async deepCheck() {
    const b = await this.request('GET', `/boards/${this.boardId}?fields=name,prefs&memberships=me`);
    const mine = (b.memberships ?? []).find((m) => m.idMember) ?? null;
    const canWrite = !mine || ['admin', 'normal'].includes(mine.memberType);
    return [{ ok: canWrite, name: 'Pano yazma yetkisi', detail: `${b.name} (${mine?.memberType ?? 'bilinmiyor'}); yorum, taşıma ve etiket için gerekli` }];
  }

  lists() { return this.request('GET', `/boards/${this.boardId}/lists?filter=open&fields=name,pos`); }
  cards() { return this.request('GET', `/boards/${this.boardId}/cards/open?fields=idShort,name,desc,url,idList,pos,labels`); }
  move(cardId, listId) { return this.request('PUT', `/cards/${cardId}`, { idList: listId, pos: 'bottom' }); }
  comment(cardId, text) { return this.request('POST', `/cards/${cardId}/actions/comments`, { text: `${MARKER}\n\n${text}`.slice(0, 16_000) }); }
  async createList(name) {
    const { id } = await this.request('GET', `/boards/${this.boardId}?fields=id`);
    return this.request('POST', '/lists', { idBoard: id, name, pos: 'bottom' });
  }

  /** İnsanların yazdığı yorumlar, eskiden yeniye. Bot ayrı hesap olmadığı için kendi yorumlarımız işaretten tanınır. */
  async humanComments(cardId) {
    const actions = await this.request('GET', `/cards/${cardId}/actions?filter=commentCard&limit=1000`);
    return actions
      .filter((a) => !a.data.text.startsWith(MARKER))
      .map((a) => ({ date: a.date, author: a.memberCreator?.fullName ?? '?', text: a.data.text }))
      .reverse();
  }

  async creatorUsername(cardId) {
    const actions = await this.request('GET', `/cards/${cardId}/actions?filter=createCard,copyCard,convertToCardFromCheckItem,emailCard&limit=10`);
    return actions[0]?.memberCreator?.username ?? null;
  }

  async checklists(cardId) {
    const lists = await this.request('GET', `/cards/${cardId}/checklists`);
    return lists.map((l) => `${l.name}:\n` + l.checkItems.map((i) => `- [${i.state === 'complete' ? 'x' : ' '}] ${i.name}`).join('\n')).join('\n\n');
  }

  async setBlocked(cardId) {
    const labels = await this.request('GET', `/boards/${this.boardId}/labels?limit=1000`);
    let label = labels.find((l) => l.name.toLowerCase() === BLOCKED);
    if (!label) {
      const { id } = await this.request('GET', `/boards/${this.boardId}?fields=id`);
      label = await this.request('POST', '/labels', { idBoard: id, name: BLOCKED, color: 'red' });
    }
    const card = await this.request('GET', `/cards/${cardId}?fields=idLabels`);
    if (!card.idLabels.includes(label.id)) await this.request('POST', `/cards/${cardId}/idLabels`, { value: label.id });
  }

  /** Yerel bir dosyayı task'a ek olarak yükler. */
  attachFile(cardId, file, name) {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)]), name);
    form.append('name', name);
    return this.request('POST', `/cards/${cardId}/attachments`, form);
  }

  async downloadAttachments(cardId, dir) {
    const all = await this.request('GET', `/cards/${cardId}/attachments`);
    const links = all.filter((a) => !a.isUpload).map((a) => a.url);
    const files = all.filter((a) => a.isUpload).map((a) => {
      const name = a.fileName ?? a.name;
      return { name, bytes: a.bytes, url: `${this.base}/cards/${cardId}/attachments/${a.id}/download/${encodeURIComponent(name)}` };
    });
    const r = await saveAttachments(this.fetch, files, dir, { Authorization: this.auth });
    return { saved: r.saved, links: [...links, ...r.links] };
  }
}

export default {
  type: 'trello',
  nativeKeys: false,
  validate: (cfg) => (boardShortLink(cfg.board) ? [] : ['board: https://trello.com/b/... adresi olmalı']),
  identity: (cfg) => `trello:${boardShortLink(cfg.board)}`,
  create: (cfg) => new Trello(cfg),
};
