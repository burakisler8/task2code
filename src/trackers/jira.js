import fs from 'node:fs';
import { MARKER, BLOCKED, apiRequest, saveAttachments } from './common.js';

/** ADF (Atlassian belge biçimi) → düz metin. */
export function adfText(n) {
  if (!n) return '';
  if (typeof n === 'string') return n;
  const kids = (n.content ?? []).map(adfText);
  switch (n.type) {
    case 'text': return n.text ?? '';
    case 'hardBreak': return '\n';
    case 'mention': return n.attrs?.text ?? '@kullanıcı';
    case 'inlineCard': return n.attrs?.url ?? '';
    case 'listItem': return `- ${kids.join('').trim()}\n`;
    case 'codeBlock': return `\`\`\`\n${kids.join('')}\n\`\`\`\n`;
    case 'paragraph': case 'heading': return `${kids.join('')}\n`;
    default: return kids.join('');
  }
}

const MENTION = /\[~accountid:([^\]]+)\]/;

/** Düz metin → ADF. Üç tırnaklı bloklar kod bloğu, `[~accountid:ID]` etiketi kişi anması olur. */
export function toAdf(text) {
  const inline = (line) => line.split(new RegExp(MENTION.source, 'g')).flatMap((part, i) => {
    if (i % 2) return [{ type: 'mention', attrs: { id: part } }];
    return part ? [{ type: 'text', text: part }] : [];
  });
  const content = [];
  String(text).split(/```[^\n]*\n([\s\S]*?)```/).forEach((part, i) => {
    if (i % 2) { content.push({ type: 'codeBlock', content: [{ type: 'text', text: part.replace(/\n$/, '') || ' ' }] }); return; }
    for (const para of part.split(/\n{2,}/)) {
      if (!para.trim()) continue;
      const nodes = para.trim().split('\n').flatMap((line, j) => [...(j ? [{ type: 'hardBreak' }] : []), ...inline(line)]);
      content.push({ type: 'paragraph', content: nodes });
    }
  });
  return { type: 'doc', version: 1, content: content.length ? content : [{ type: 'paragraph', content: [] }] };
}

/**
 * Jira Cloud REST v3 istemcisi, tek bir projeye bağlıdır. Sütun = iş akışı durumu (status).
 * Kart taşımak "geçiş" (transition) ister; iş akışı hedef duruma doğrudan geçişe izin vermelidir.
 * Durum oluşturma API'de yoktur, Jira ayarlarından elle eklenir.
 */
export class Jira {
  constructor({ site, project }, { email = process.env.JIRA_EMAIL, token = process.env.JIRA_API_TOKEN, fetchImpl = fetch } = {}) {
    if (!email || !token) throw new Error('JIRA_EMAIL ve JIRA_API_TOKEN ortam değişkenleri tanımlı değil (docs/saglayicilar.md: Jira)');
    this.site = site.replace(/\/+$/, '');
    this.project = project;
    this.auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
    this.fetch = fetchImpl;
  }

  request(method, url, body) {
    return apiRequest(this.fetch, 'Jira', method, `${this.site}/rest/api/3${url}`, { headers: { Authorization: this.auth }, body });
  }

  async check() { return { ok: true, detail: (await this.request('GET', '/myself')).displayName }; }
  mention(accountId) { return `[~accountid:${accountId}]`; }

  /** Derin denetim: gereken izinler ve bir issue için geçiş yapılabiliyor mu. */
  async deepCheck() {
    const perms = (await this.request('GET', `/mypermissions?projectKey=${encodeURIComponent(this.project)}&permissions=BROWSE_PROJECTS,ADD_COMMENTS,TRANSITION_ISSUES,EDIT_ISSUES,CREATE_ATTACHMENTS`)).permissions ?? {};
    const out = Object.entries({ BROWSE_PROJECTS: 'görme', ADD_COMMENTS: 'yorum', TRANSITION_ISSUES: 'durum geçişi', EDIT_ISSUES: 'etiket', CREATE_ATTACHMENTS: 'dosya ekleme (ekran görüntüsü için)' })
      .map(([k, label]) => ({ ok: perms[k]?.havePermission === true, name: `Jira izni: ${label}`, detail: k }));
    const sample = (await this.cards({ skip: [] })).slice(0, 1)[0];
    if (sample) {
      const tr = await this.request('GET', `/issue/${sample.id}/transitions`);
      out.push({ ok: (tr.transitions ?? []).length > 0, name: 'Geçişler', detail: `${sample.key}: ${(tr.transitions ?? []).map((t) => t.to?.name).join(', ') || 'geçiş yok (workflow kısıtı?)'}` });
    }
    return out;
  }

  async lists() {
    const types = await this.request('GET', `/project/${this.project}/statuses`);
    const byId = new Map(types.flatMap((t) => t.statuses).map((s) => [s.id, { id: s.id, name: s.name }]));
    return [...byId.values()];
  }

  /** `skip`: getirilmeyecek sütunların kimlikleri (biten işler sonsuza kadar birikmesin). */
  async cards({ skip = [] } = {}) {
    const jql = `project = "${this.project}"${skip.length ? ` AND status NOT IN (${skip.join(',')})` : ''} ORDER BY Rank ASC`;
    const out = [];
    let nextPageToken;
    for (let page = 0; page < 20; page++) {
      const r = await this.request('POST', '/search/jql', { jql, fields: ['summary', 'description', 'status', 'labels'], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) });
      for (const i of r.issues) {
        out.push({
          id: i.key, key: i.key, idShort: Number(i.key.split('-').pop()), name: i.fields.summary, desc: adfText(i.fields.description).trim(),
          url: `${this.site}/browse/${i.key}`, idList: i.fields.status.id, pos: out.length, labels: (i.fields.labels ?? []).map((name) => ({ name })),
        });
      }
      nextPageToken = r.nextPageToken;
      if (!nextPageToken || r.isLast) break;
    }
    return out;
  }

  async move(id, listId) {
    const { transitions } = await this.request('GET', `/issue/${id}/transitions`);
    const t = transitions.find((x) => x.to.id === listId);
    if (!t) throw new Error(`Jira iş akışı ${id} için bu duruma geçişe izin vermiyor (şu an geçilebilenler: ${transitions.map((x) => x.to.name).join(', ') || 'yok'})`);
    return this.request('POST', `/issue/${id}/transitions`, { transition: { id: t.id } });
  }

  comment(id, text) { return this.request('POST', `/issue/${id}/comment`, { body: toAdf(`${MARKER}\n\n${text}`.slice(0, 30_000)) }); }

  async humanComments(id) {
    const r = await this.request('GET', `/issue/${id}/comment?orderBy=created&maxResults=100`);
    return r.comments
      .map((c) => ({ date: new Date(c.created).toISOString(), author: c.author?.displayName ?? '?', text: adfText(c.body).trim() }))
      .filter((c) => !c.text.startsWith(MARKER));
  }

  async creatorUsername(id) { return (await this.request('GET', `/issue/${id}?fields=reporter`)).fields.reporter?.accountId ?? null; }
  async checklists() { return ''; }
  setBlocked(id) { return this.request('PUT', `/issue/${id}`, { update: { labels: [{ add: BLOCKED }] } }); }

  /** Yerel bir dosyayı issue'ya ek olarak yükler. */
  attachFile(id, file, name) {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)]), name);
    return apiRequest(this.fetch, 'Jira', 'POST', `${this.site}/rest/api/3/issue/${id}/attachments`, { headers: { Authorization: this.auth, 'X-Atlassian-Token': 'no-check' }, body: form });
  }

  async downloadAttachments(id, dir) {
    const { fields } = await this.request('GET', `/issue/${id}?fields=attachment`);
    const files = (fields.attachment ?? []).map((a) => ({ name: a.filename, bytes: a.size, url: a.content }));
    return saveAttachments(this.fetch, files, dir, { Authorization: this.auth });
  }
}

export default {
  type: 'jira',
  nativeKeys: true,
  validate: (cfg) => [
    ...(/^https:\/\/[^/\s]+/.test(cfg.site ?? '') ? [] : ['site: https://sirket.atlassian.net gibi bir adres olmalı']),
    ...(/^[A-Z][A-Z0-9_]*$/.test(cfg.project ?? '') ? [] : ['project: Jira proje anahtarı (ör. PROJ) olmalı']),
  ],
  identity: (cfg) => `jira:${new URL(cfg.site).host}/${cfg.project}`,
  create: (cfg) => new Jira(cfg),
};
