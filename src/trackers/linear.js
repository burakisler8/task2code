import { MARKER, BLOCKED, apiRequest } from './common.js';

/**
 * Linear GraphQL istemcisi, tek bir takıma (team) bağlıdır. Sütun = iş akışı durumu (workflow state).
 * Kart sırası kart numarasıdır. Linear'a yüklenmiş dosyalar kimlik doğrulama istediği için
 * indirilmez; ekler bağlantı olarak listelenir.
 */
export class Linear {
  constructor({ team }, { key = process.env.LINEAR_API_KEY, fetchImpl = fetch } = {}) {
    if (!key) throw new Error('LINEAR_API_KEY ortam değişkeni tanımlı değil (docs/saglayicilar.md: Linear)');
    this.team = team;
    this.key = key;
    this.fetch = fetchImpl;
  }

  async gql(query, variables = {}) {
    const r = await apiRequest(this.fetch, 'Linear', 'POST', 'https://api.linear.app/graphql', { headers: { Authorization: this.key }, body: { query, variables } });
    if (r.errors?.length) throw new Error(`Linear: ${r.errors.map((e) => e.message).join('; ').slice(0, 300)}`);
    return r.data;
  }

  async check() { return { ok: true, detail: (await this.gql('{ viewer { displayName } }')).viewer.displayName }; }
  mention(name) { return `@${name}`; }

  /** Derin denetim: takım erişilebilir mi ve durumları var mı. */
  async deepCheck() {
    const id = await this.teamId();
    const states = await this.lists();
    return [{ ok: !!id, name: 'Linear takımı', detail: this.team }, { ok: states.length > 0, name: 'İş akışı durumları', detail: `${states.length} durum` }];
  }

  async teamId() {
    this._teamId ??= (await this.gql('query($k:String!){ teams(filter:{key:{eq:$k}}){ nodes{ id } } }', { k: this.team })).teams.nodes[0]?.id;
    if (!this._teamId) throw new Error(`Linear takımı bulunamadı: ${this.team}`);
    return this._teamId;
  }

  async lists() {
    return (await this.gql('query($k:String!){ workflowStates(filter:{team:{key:{eq:$k}}}, first:100){ nodes{ id name } } }', { k: this.team })).workflowStates.nodes;
  }

  async cards({ skip = [] } = {}) {
    const filter = { team: { key: { eq: this.team } }, ...(skip.length ? { state: { id: { nin: skip } } } : {}) };
    const q = `query($f:IssueFilter,$after:String){ issues(filter:$f, first:100, after:$after){ pageInfo{ hasNextPage endCursor }
      nodes{ id identifier number title description url state{ id } labels{ nodes{ name } } } } }`;
    const out = [];
    let after = null;
    for (let page = 0; page < 20; page++) {
      const { issues } = await this.gql(q, { f: filter, after });
      for (const i of issues.nodes) {
        out.push({ id: i.id, key: i.identifier, idShort: i.number, name: i.title, desc: i.description ?? '', url: i.url, idList: i.state.id, pos: i.number, labels: i.labels.nodes });
      }
      if (!issues.pageInfo.hasNextPage) break;
      after = issues.pageInfo.endCursor;
    }
    return out.sort((a, b) => a.pos - b.pos);
  }

  move(id, stateId) { return this.gql('mutation($id:String!,$s:String!){ issueUpdate(id:$id, input:{stateId:$s}){ success } }', { id, s: stateId }); }
  comment(id, text) { return this.gql('mutation($id:String!,$b:String!){ commentCreate(input:{issueId:$id, body:$b}){ success } }', { id, b: `${MARKER}\n\n${text}`.slice(0, 60_000) }); }

  async humanComments(id) {
    const { issue } = await this.gql('query($id:String!){ issue(id:$id){ comments(first:100){ nodes{ body createdAt user{ displayName } } } } }', { id });
    return issue.comments.nodes
      .filter((c) => !c.body.startsWith(MARKER))
      .map((c) => ({ date: new Date(c.createdAt).toISOString(), author: c.user?.displayName ?? '?', text: c.body }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async creatorUsername(id) { return (await this.gql('query($id:String!){ issue(id:$id){ creator{ displayName } } }', { id })).issue.creator?.displayName ?? null; }
  async checklists() { return ''; }

  async setBlocked(id) {
    const found = await this.gql('query($k:String!){ issueLabels(filter:{name:{eqIgnoreCase:"blocked"}, team:{key:{eq:$k}}}){ nodes{ id } } }', { k: this.team });
    let labelId = found.issueLabels.nodes[0]?.id;
    if (!labelId) {
      labelId = (await this.gql('mutation($t:String!){ issueLabelCreate(input:{name:"blocked", color:"#e5484d", teamId:$t}){ issueLabel{ id } } }', { t: await this.teamId() })).issueLabelCreate.issueLabel.id;
    }
    return this.gql('mutation($id:String!,$l:String!){ issueAddLabel(id:$id, labelId:$l){ success } }', { id, l: labelId });
  }

  async downloadAttachments(id) {
    const { issue } = await this.gql('query($id:String!){ issue(id:$id){ attachments{ nodes{ title url } } } }', { id });
    return { saved: [], links: issue.attachments.nodes.map((a) => `${a.title ?? 'ek'}: ${a.url}`) };
  }

  async createList(name) {
    return this.gql('mutation($t:String!,$n:String!){ workflowStateCreate(input:{teamId:$t, name:$n, type:"unstarted", color:"#95a2b3"}){ success } }', { t: await this.teamId(), n: name });
  }
}

export default {
  type: 'linear',
  nativeKeys: true,
  validate: (cfg) => (/^[A-Z][A-Z0-9]*$/i.test(cfg.team ?? '') ? [] : ['team: Linear takım anahtarı (ör. ENG) olmalı']),
  identity: (cfg) => `linear:${cfg.team.toUpperCase()}`,
  create: (cfg) => new Linear({ ...cfg, team: cfg.team.toUpperCase() }),
};
