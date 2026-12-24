import fs from 'node:fs';
import path from 'node:path';
import { run, safeEnv, writeFileAtomic } from '../util.js';
import { SCHEMAS, finish, formatInstruction, strictSchema, systemPrompt } from './common.js';

const KEEP = /^(OPENAI_|CODEX_)/;
const bin = () => process.env.CODEX_BIN ?? 'codex';

/** `codex exec --json` olay satırlarından harcanan token'ları ve hata iletisini çıkarır. */
export function parseEvents(stdout) {
  let usage = null, error = null;
  for (const line of stdout.split(/\r?\n/)) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type === 'turn.completed') usage = e.usage ?? usage;
    if (e.type === 'turn.failed') error = e.error?.message ?? 'turn.failed';
    if (e.type === 'error') error = e.message ?? error;
  }
  return { usage, error };
}

/**
 * OpenAI Codex CLI (`codex exec`). Yetki yalnızca kum havuzu (sandbox) ile sınırlanır:
 * analizde salt okunur, geliştirme ve review'da çalışma klasöründe yazılabilir. Komut bazında izin listesi yoktur
 * ve harcama üst sınırı (budgetUsd) uygulanmaz; yalnızca token sayısı kaydedilir.
 */
export default {
  name: 'codex',
  async check() {
    const r = await run(bin(), ['--version']);
    return { ok: r.code === 0, detail: r.stdout.trim() || r.stderr.trim() };
  },

  async run(stage, { project, cfg, cwd, prompt, tmpDir }) {
    const schemaFile = path.join(tmpDir, `${stage}-schema.json`);
    const outFile = path.join(tmpDir, `${stage}-cevap.json`);
    writeFileAtomic(schemaFile, JSON.stringify(strictSchema(SCHEMAS[stage])));
    fs.rmSync(outFile, { force: true });
    const args = [
      'exec', '--json', '--skip-git-repo-check', '--output-schema', schemaFile, '--output-last-message', outFile,
      '--sandbox', stage === 'analyze' ? 'read-only' : 'workspace-write', '-C', cwd,
      ...(cfg.model ? ['-m', cfg.model] : []),
      '-', // istem stdin'den okunur
    ];
    const input = `${systemPrompt(stage, project)}\n\n---\n\n${prompt}\n\n${formatInstruction(stage)}`;
    const r = await run(bin(), args, { cwd, input, timeoutMs: project.limits.stageMinutes * 60_000, env: safeEnv(project.passEnv, [], KEEP) });
    const { usage, error } = parseEvents(r.stdout);
    const text = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
    return finish(stage, { text, usage, stderr: `${error ?? ''} ${r.stderr}`, timedOut: r.timedOut, code: r.code });
  },
};
