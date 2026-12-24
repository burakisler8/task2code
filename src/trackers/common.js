import fs from 'node:fs';
import path from 'node:path';

/** Otomasyonun yazdığı yorumların başındaki işaret; kendi yorumlarımızı insan yorumundan ayırır. */
export const MARKER = '🤖 Otomasyon';
export const BLOCKED = 'blocked';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * JSON döndüren HTTP isteği. 429 ve GET'teki 5xx tekrarlanır.
 * Yazma isteği 5xx sonrası tekrarlanmaz: işlenmiş olabilir, yorum iki kez gider.
 */
export async function apiRequest(fetchImpl, label, method, url, { headers = {}, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, {
      method,
      // FormData'da Content-Type'ı (sınır değeriyle) fetch kendisi koyar.
      headers: { Accept: 'application/json', ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) { const text = await res.text(); return text ? JSON.parse(text) : null; }
    const retry = res.status === 429 || (res.status >= 500 && method === 'GET');
    if (retry && attempt < 3) { await sleep(2000 * 2 ** attempt); continue; }
    throw new Error(`${label} ${method} ${url.split('?')[0]} → ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

const ATTACH_OK = /\.(png|jpe?g|gif|webp|pdf|txt|log|json|xml|csv|md)$/i;

/**
 * Ekran görüntüsü ve log eklerini indirir (en fazla 10 dosya, dosya başına 10 MB).
 * files: [{ name, bytes, url }]. İndirilemeyenler `links` içinde açıklamayla döner.
 */
export async function saveAttachments(fetchImpl, files, dir, headers = {}) {
  const saved = [], links = [];
  for (const f of files) {
    if (saved.length >= 10 || f.bytes > 10_000_000 || !ATTACH_OK.test(f.name)) { links.push(`${f.name} (indirilmedi)`); continue; }
    const res = await fetchImpl(f.url, { headers, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) { links.push(`${f.name} (indirilemedi: ${res.status})`); continue; }
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${saved.length + 1}-${f.name.replace(/[^\w.-]+/g, '_').slice(-80)}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    saved.push(file);
  }
  return { saved, links };
}
