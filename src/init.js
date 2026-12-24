import readline from 'node:readline';
import YAML from 'yaml';
import { TRACKERS } from './trackers/index.js';
import { PROVIDERS } from './ai/index.js';

/** Sihirbazın cevaplarından config.yaml proje bölümünü üretir (saf fonksiyon). */
export function buildProject(a) {
  const tracker = { type: a.tracker };
  if (a.tracker === 'trello') tracker.board = a.trackerRef;
  else if (a.tracker === 'jira') Object.assign(tracker, { site: a.trackerSite, project: a.trackerRef });
  else tracker.team = a.trackerRef;
  const project = { id: a.id, repo: a.repo, tracker, commands: { test: a.test }, ticketPrefix: a.prefix || undefined, ai: {} };
  for (const s of ['analyze', 'develop', 'review']) project.ai[s] = { provider: a[s] ?? 'claude' };
  if (a.lang && a.lang !== 'tr') project.lang = a.lang;
  return YAML.stringify({ projects: [JSON.parse(JSON.stringify(project))] });
}

const ASK = [
  ['id', 'Proje adı (kısa, boşluksuz)'],
  ['repo', 'Repo adresi (https://... veya git@...)'],
  ['tracker', `Takip sistemi (${Object.keys(TRACKERS).join(' / ')})`, Object.keys(TRACKERS)],
  ['trackerSite', 'Jira adresi (https://sirket.atlassian.net)', null, (a) => a.tracker === 'jira'],
  ['trackerRef', 'Pano adresi / proje anahtarı / ekip anahtarı'],
  ['test', 'Test komutu (ör. npm test)'],
  ['analyze', `Analiz AI'ı (${Object.keys(PROVIDERS).join(' / ')})`, Object.keys(PROVIDERS), null, 'claude'],
  ['develop', 'Geliştirme AI\'ı', Object.keys(PROVIDERS), null, 'claude'],
  ['review', 'Review AI\'ı', Object.keys(PROVIDERS), null, 'claude'],
  ['lang', 'Bot dili (tr / en)', ['tr', 'en'], null, 'tr'],
];

/** Soruları sırayla sorar (stdin borudan da gelebilir). */
export async function wizard(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const question = async (label) => { output.write(label); const r = await lines.next(); if (r.done) throw new Error('Girdi bitti, sorular tamamlanamadı'); return r.value; };
  const answers = {};
  try {
    for (const [key, label, options, when, def] of ASK) {
      if (when && !when(answers)) continue;
      for (;;) {
        const v = (await question(`${label}${def ? ` [${def}]` : ''}: `)).trim() || def || '';
        if (!v) { output.write('  boş bırakılamaz\n'); continue; }
        if (options && !options.includes(v)) { output.write(`  şunlardan biri olmalı: ${options.join(', ')}\n`); continue; }
        answers[key] = v; break;
      }
    }
  } finally { rl.close(); }
  return answers;
}
