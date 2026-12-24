import { t } from './i18n.js';

/**
 * Son `hours` saatin özeti: merge edilenler, takılanlar, cevap bekleyenler ve harcama.
 * events: olaylar.jsonl satırları, usage: kullanim.jsonl satırları, state: state.json.
 */
export function buildReport({ project, events, usage, state, now = new Date(), hours = 24 }) {
  const lang = project.lang;
  const since = new Date(now.getTime() - hours * 3600_000).toISOString();
  const recent = events.filter((e) => e.at >= since);
  const tickets = (type) => [...new Set(recent.filter((e) => e.type === type).map((e) => e.ticket))];
  const merged = tickets('merged');
  const blocked = tickets('blocked').filter((x) => state.cards && Object.values(state.cards).some((c) => c.ticket === x));
  const waiting = Object.values(state.cards ?? {}).filter((c) => c.status === 'waiting').map((c) => c.ticket);
  const spend = usage.filter((u) => u.at >= since);
  const usd = spend.reduce((sum, u) => sum + (u.usd ?? 0), 0);
  const none = t(lang, 'report.none');
  const line = (label, items) => `${t(lang, label)}: ${items.length ? items.join(', ') : none}`;
  const tokens = spend.reduce((sum, u) => sum + (u.tokens?.input_tokens ?? 0) + (u.tokens?.output_tokens ?? 0), 0);
  return [
    t(lang, 'report.title', { project: project.id, hours }),
    line('report.merged', merged),
    line('report.blocked', blocked),
    line('report.waiting', waiting),
    `${t(lang, 'report.cost')}: $${usd.toFixed(2)}${tokens ? ` + ${tokens.toLocaleString('en-US')} token` : ''}`,
  ].join('\n');
}
