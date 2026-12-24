import claude from './claude.js';
import codex from './codex.js';
import gemini from './gemini.js';

/**
 * AI araçları (komut satırı). Yenisini eklemek için bir dosya yaz, buraya ekle (docs/saglayicilar.md).
 *
 * Bir sağlayıcı şunları sağlar:
 *   name, check() → { ok, detail },
 *   run(aşama, { project, cfg, cwd, prompt, addDir, tmpDir }) → { kind: 'ok' | 'limit' | 'budget' | 'error', cost, data?, message? }
 * `cfg` aşamanın ayarıdır (config.yaml → ai.<aşama>: provider, model, budgetUsd).
 * Her aşama (analyze, develop, review) ayrı bir sağlayıcıya verilebilir.
 */
export const PROVIDERS = Object.fromEntries([claude, codex, gemini].map((p) => [p.name, p]));

/** Aşamayı projede ayarlanan sağlayıcıyla çalıştırır. */
export function runAi(stage, opts) {
  const cfg = opts.project.ai[stage];
  return PROVIDERS[cfg.provider].run(stage, { ...opts, cfg });
}
