import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../paths.js';

export const PLUGIN = path.join(ROOT, 'plugin');

const str = { type: 'string' };
const questions = {
  type: 'array',
  items: { type: 'object', required: ['question', 'recommendation'], properties: { question: str, options: { type: 'array', items: str }, recommendation: str } },
};
/** Her aşamanın cevabı bu şemaya uyar; şemayı desteklemeyen araçlarda cevap sonradan doğrulanır. */
export const SCHEMAS = {
  analyze: { type: 'object', required: ['analysis_md', 'questions'], properties: { analysis_md: str, questions } },
  develop: { type: 'object', required: ['status', 'commit_title', 'summary', 'questions'], properties: { status: { enum: ['done', 'needs_decision'] }, commit_title: str, summary: str, questions } },
  resolve: { type: 'object', required: ['resolved', 'summary'], properties: { resolved: { type: 'boolean' }, summary: str } },
  review: { type: 'object', required: ['approved', 'summary', 'issues'], properties: { approved: { type: 'boolean' }, summary: str, issues: { type: 'array', items: str } } },
};

/** Dile özgü sürüm varsa (SKILL.en.md) onu, yoksa SKILL.md'yi okur. */
export function skillBody(name, lang = 'tr') {
  const dir = path.join(PLUGIN, 'skills', name);
  const localized = path.join(dir, `SKILL.${lang}.md`);
  const file = lang !== 'tr' && fs.existsSync(localized) ? localized : path.join(dir, 'SKILL.md');
  return fs.readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
}

/** Aşamanın skill'i; projede açıksa caveman da eklenir. */
export function systemPrompt(stage, project) {
  return [skillBody(stage, project.lang), ...(project.caveman.includes(stage) ? [skillBody('caveman', project.lang)] : [])].join('\n\n');
}

/** OpenAI'nin katı şema kipi her alanın zorunlu olmasını ve fazladan alan olmamasını ister. */
export function strictSchema(schema) {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, strictSchema(v)]));
  if (out.type === 'object' && out.properties) Object.assign(out, { required: Object.keys(out.properties), additionalProperties: false });
  return out;
}

/** Serbest metnin içinden JSON nesnesini çıkarır (düz JSON, ```json bloğu ya da ilk { ile son } arası). */
export function extractJson(text) {
  const s = String(text ?? '').trim();
  const candidates = [s, /```(?:json)?\s*([\s\S]*?)```/i.exec(s)?.[1], s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)];
  for (const c of candidates) {
    try { const v = JSON.parse(c); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* sıradaki aday */ }
  }
  return null;
}

/** Cevap aşamanın şemasına uymuyorsa nedenini, uyuyorsa null döner. */
export function validateResult(stage, data) {
  const schema = SCHEMAS[stage];
  for (const key of schema.required) {
    if (!(key in data)) return `cevapta "${key}" alanı yok`;
    const want = schema.properties[key];
    const value = data[key];
    if (want.type === 'string' && typeof value !== 'string') return `"${key}" metin olmalı`;
    if (want.type === 'boolean' && typeof value !== 'boolean') return `"${key}" true/false olmalı`;
    if (want.type === 'array' && !Array.isArray(value)) return `"${key}" liste olmalı`;
    if (want.enum && !want.enum.includes(value)) return `"${key}" şunlardan biri olmalı: ${want.enum.join(', ')}`;
  }
  return null;
}

/** Şemayı dayatamayan araçlara cevabın biçimini prompt içinde anlatır. */
export function formatInstruction(stage) {
  return `Cevabını yalnızca şu JSON şemasına uyan TEK bir JSON nesnesi olarak ver. Başına veya sonuna açıklama, markdown ya da kod bloğu ekleme:\n${JSON.stringify(SCHEMAS[stage])}`;
}

/** Araç çıktısındaki kota ve hız sınırı hatalarını tanır; sistem bu durumda bekleyip yeniden dener. */
export const LIMIT = /(usage|session|weekly|rate|quota).{0,20}limit|limit.{0,30}reset|overloaded|resource_exhausted|too many requests|\b429\b|quota exceeded/i;

/** Araç çıktısını sonuç biçimine çevirir (nesne yoksa hata). */
export function finish(stage, { text, cost = 0, usage = null, stderr = '', timedOut = false, code = 0 }) {
  if (timedOut) return { kind: 'error', cost, message: 'zaman aşımı' };
  const data = extractJson(text);
  if (data) {
    const problem = validateResult(stage, data);
    if (!problem) return { kind: 'ok', cost, data, usage };
    return { kind: 'error', cost, message: `AI cevabı geçersiz: ${problem}` };
  }
  const all = `${text ?? ''} ${stderr}`;
  if (LIMIT.test(all)) return { kind: 'limit', cost, message: all.trim().slice(0, 300) };
  return { kind: 'error', cost, message: (all.trim() || `çıkış kodu ${code}`).slice(0, 500) };
}
