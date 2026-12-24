import http from 'node:http';
import crypto from 'node:crypto';

const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Webhook dinleyici: POST /hook/<gizli> geldiğinde (kısa süre birleştirilerek) onTick çalışır.
 * Gizli değer ortamdan gelir; boşsa sunucu açılmaz. Gövde okunmaz (içeriğe güvenilmez, yalnızca tetikler).
 */
export function createServer({ secret, onTick, debounceMs = 5000, log = () => {} }) {
  if (!secret || secret.length < 16) throw new Error('Webhook gizli değeri en az 16 karakter olmalı');
  let timer = null, running = false, again = false;
  const fire = async () => {
    if (running) { again = true; return; }
    running = true;
    try { await onTick(); } catch (e) { log(`tick hatası: ${e.message}`); }
    running = false;
    if (again) { again = false; schedule(); }
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(fire, debounceMs); timer.unref?.(); };
  const server = http.createServer((req, res) => {
    const m = /^\/hook\/([\w-]+)$/.exec(req.url ?? '');
    if (req.method === 'GET' && req.url === '/saglik') { res.writeHead(200).end('ok'); return; }
    if (!m || !same(m[1], secret)) { res.writeHead(404).end(); return; }
    if (!['POST', 'GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    req.resume();
    schedule();
    res.writeHead(200).end('ok');
  });
  server.on('close', () => clearTimeout(timer));
  return server;
}
