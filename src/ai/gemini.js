import { run, safeEnv } from '../util.js';
import { finish, formatInstruction, systemPrompt } from './common.js';

const KEEP = /^(GEMINI_|GOOGLE_API_KEY|GOOGLE_GENAI_|GOOGLE_CLOUD_)/;
const bin = () => process.env.GEMINI_BIN ?? 'gemini';

/** `gemini --output-format json` tek bir JSON nesnesi basar: { response, stats }. */
export function parseOutput(stdout) {
  try { const o = JSON.parse(stdout); return { text: o.response ?? '', error: o.error?.message ?? null }; } catch { return { text: stdout, error: null }; }
}

/**
 * Google Gemini CLI. Şema dayatılmaz; cevap prompt'taki talimata göre üretilir ve sonradan doğrulanır.
 * Analizde yazma ve komut araçları kapalıdır. Geliştirme ve review'da testleri çalıştırabilmesi için
 * `--approval-mode yolo` gerekir: tüm araçlar onaysız çalışır, komut bazında izin listesi yoktur.
 * Harcama üst sınırı (budgetUsd) uygulanmaz. Bu sağlayıcı Claude ve Codex kadar denenmemiştir.
 */
export default {
  name: 'gemini',
  async check() {
    const r = await run(bin(), ['--version']);
    return { ok: r.code === 0, detail: r.stdout.trim() || r.stderr.trim() };
  },

  async run(stage, { project, cfg, cwd, prompt }) {
    const args = [
      '-p', 'Stdin\'deki görevi yap ve yalnızca istenen JSON nesnesini yaz.', '--output-format', 'json',
      '--approval-mode', stage === 'analyze' ? 'default' : 'yolo',
      ...(cfg.model ? ['-m', cfg.model] : []),
    ];
    const input = `${systemPrompt(stage, project)}\n\n---\n\n${prompt}\n\n${formatInstruction(stage)}`;
    const r = await run(bin(), args, { cwd, input, timeoutMs: project.limits.stageMinutes * 60_000, env: safeEnv(project.passEnv, [], KEEP) });
    const { text, error } = parseOutput(r.stdout);
    return finish(stage, { text, stderr: `${error ?? ''} ${r.stderr}`, timedOut: r.timedOut, code: r.code });
  },
};
