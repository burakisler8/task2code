import fs from 'node:fs';
import path from 'node:path';

const FILE = 'olaylar.jsonl';

/** Proje klasörüne tek satırlık bir olay yazar (rapor ve panel bunlardan beslenir). Hata fırlatmaz. */
export function logEvent(dir, event) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, FILE), JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');
  } catch { /* olay kaydı hiçbir zaman asıl işi durdurmamalı */ }
}

/** Bir JSONL dosyasını okur; bozuk satırları atlar. */
export function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

export const readEvents = (dir) => readJsonl(path.join(dir, FILE));
export const readUsage = (dir) => readJsonl(path.join(dir, 'kullanim.jsonl'));
