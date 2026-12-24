import gitlab from './gitlab.js';
import github from './github.js';
import bitbucket from './bitbucket.js';

/**
 * Kod barındırma servisleri (git sunucusu). Yenisini eklemek için bir dosya yaz, buraya ekle (docs/saglayicilar.md).
 *
 * Bir servis şu yöntemleri sağlar:
 *   check() → { ok, detail }, commitsUrl(branch),
 *   openMr({ source, target, title, description }) → { id, url }   (açık olan varsa günceller),
 *   mr(id) → { state: 'open' | 'merged' | 'closed' },
 *   mergeWhenReady(id, sha, bekleDakika) → { ok, reason? }          (yalnızca test edilen sha'yı merge eder).
 * Modül tarafı: type, detect(host adı), create({ host, path }).
 */
export const HOSTS = Object.fromEntries([gitlab, github, bitbucket].map((h) => [h.type, h]));

/** Repo adresinin sunucu adından servisi tahmin eder; bulamazsa null (ayarda `gitHost` verilir). */
export const detectHost = (hostname) => Object.values(HOSTS).find((h) => h.detect(hostname))?.type ?? null;
