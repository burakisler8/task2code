const BODY = {
  slack: (text) => ({ text }),
  teams: (text) => ({ text }),
  discord: (text) => ({ content: text.slice(0, 1900) }),
};

/**
 * Slack, Discord veya Teams gelen-webhook adresine mesaj gönderen fonksiyon üretir.
 * Adres config'e yazılmaz, `webhookEnv` ile adı verilen ortam değişkeninden okunur.
 * Gönderim hatası asıl işi durdurmaz; yalnızca `onError`'a bildirilir.
 */
export function makeNotifier(cfg, { env = process.env, fetchImpl = fetch, onError = () => {} } = {}) {
  if (!cfg) return null;
  const url = env[cfg.webhookEnv];
  if (!url) { onError(new Error(`${cfg.webhookEnv} ortam değişkeni tanımlı değil, bildirim gönderilmeyecek`)); return null; }
  return async (text) => {
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(BODY[cfg.type](String(text).slice(0, 3500))), signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`${cfg.type} webhook → ${res.status}`);
    } catch (e) { onError(e); }
  };
}
