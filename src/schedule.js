import { localTime } from './util.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export function parseEvery(text) {
  const m = /^(\d+)(m|h)$/.exec(text ?? '');
  if (!m || Number(m[1]) === 0) return null;
  return Number(m[1]) * (m[2] === 'h' ? 3_600_000 : 60_000);
}

export function validateSchedule(s, where) {
  const errors = [];
  if (!s?.at && !s?.every) errors.push(`${where}: "at" veya "every" gerekli`);
  if (s?.at && !(Array.isArray(s.at) && s.at.every(isTime))) errors.push(`${where}.at: ["09:00"] biçiminde olmalı`);
  if (s?.every && !parseEvery(s.every)) errors.push(`${where}.every: "30m" veya "1h" biçiminde olmalı`);
  if (s?.days && !(Array.isArray(s.days) && s.days.every((d) => DAYS.includes(d)))) errors.push(`${where}.days: ${DAYS.join(', ')} değerlerinden oluşmalı`);
  if (s?.between && !(Array.isArray(s.between) && s.between.length === 2 && s.between.every(isTime) && s.between[0] < s.between[1])) errors.push(`${where}.between: ["09:00", "18:00"] biçiminde olmalı`);
  return errors;
}

/** Son çalışmadan bu yana zamanı gelmiş mi? Bilgisayar kapalıyken kaçan saat, aynı gün açılınca telafi edilir. */
export function isDue(s, now, last) {
  if (s.days && !s.days.includes(DAYS[now.getDay()])) return false;
  const time = localTime(now);
  if (s.between && (time < s.between[0] || time > s.between[1])) return false;
  for (const t of s.at ?? []) {
    const [h, m] = t.split(':').map(Number);
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    if (at <= now && (!last || last < at)) return true;
  }
  // 1 dakikalık pay: görev zamanlayıcı birkaç saniye erken tetiklerse tur atlanmasın.
  if (s.every) return !last || now - last >= parseEvery(s.every) - 60_000;
  return false;
}
