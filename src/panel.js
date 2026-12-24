import { readEvents, readUsage } from './events.js';
import { readJson } from './util.js';
import path from 'node:path';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STATUS = { new: 'analiz sırasında', waiting: 'cevap bekliyor', ready: 'geliştirmede / sırada' };

/** Tek dosyalık, sunucusuz durum sayfası. Task adları dışarıdan gelir; hepsi kaçışlanır. */
export function panelHtml(projects, workRoot, now = new Date()) {
  const sections = projects.map((p) => {
    const dir = path.join(workRoot, p.id);
    const state = readJson(path.join(dir, 'state.json'), { cards: {} });
    const usage = readUsage(dir), events = readEvents(dir).slice(-15).reverse();
    const month = now.toISOString().slice(0, 7);
    const spent = usage.filter((u) => u.at?.startsWith(month)).reduce((t, u) => t + (u.usd ?? 0), 0);
    const rows = Object.values(state.cards).map((c) => `<tr><td>${esc(c.ticket)}</td><td>${esc(c.name)}</td><td>${esc(c.tested ? 'testi geçti' : STATUS[c.status] ?? c.status)}</td></tr>`).join('') || '<tr><td colspan="3">task yok</td></tr>';
    const ev = events.map((e) => `<li><time>${esc(e.at?.slice(0, 16).replace('T', ' '))}</time> ${esc(e.ticket ?? '')} <b>${esc(e.type)}</b> ${esc(e.detail ?? '')}</li>`).join('') || '<li>olay yok</li>';
    return `<section><h2>${esc(p.id)}</h2><p>branch: ${esc(state.daily?.branch ?? '-')} · bu ay: $${spent.toFixed(2)}${state.pendingMr ? ` · onay bekleyen: ${esc(state.pendingMr.url)}` : ''}</p><table><tr><th>No</th><th>Task</th><th>Durum</th></tr>${rows}</table><h3>Son olaylar</h3><ul>${ev}</ul></section>`;
  }).join('');
  return `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Durum paneli</title><style>body{font:15px system-ui;margin:2rem auto;max-width:860px;padding:0 1rem;color:#1a1a2e}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:.4rem;text-align:left}time{color:#777}section{margin-bottom:2.5rem}</style><h1>Durum paneli</h1><p>${esc(now.toISOString().slice(0, 16).replace('T', ' '))} itibarıyla</p>${sections || '<p>Etkin proje yok</p>'}</html>`;
}
