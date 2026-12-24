import fs from 'node:fs';
import path from 'node:path';
import { run, safeEnv, writeFileAtomic } from '../util.js';
import { PLUGIN, SCHEMAS, skillBody, systemPrompt } from './common.js';

export { SCHEMAS, skillBody };

const READ_GIT = ['git status', 'git diff', 'git log', 'git show', 'git blame', 'ls'];
const KEEP = /^(ANTHROPIC_|CLAUDE_CODE_OAUTH)/;

export function bashRules(commands) {
  const simple = commands.flatMap((c) => c.split(/&&|;|\|\|/)).map((c) => c.trim()).filter(Boolean);
  return [...READ_GIT, ...simple].flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`, `Bash(rtk ${c})`, `Bash(rtk ${c} *)`]);
}

/** Claude sonucunu sınıflandırır: ok, limit (bekle), budget (kartı durdur), error (yeniden dene). */
export function parseResult(r) {
  let out;
  try { out = JSON.parse(r.stdout); } catch { out = null; }
  const text = `${out?.result ?? ''} ${r.stderr}`;
  const cost = out?.total_cost_usd ?? 0;
  if (r.timedOut) return { kind: 'error', cost, message: 'zaman aşımı' };
  if (out?.subtype === 'error_max_budget_usd') return { kind: 'budget', cost, message: 'kart için ayrılan bütçe bitti' };
  if (out && !out.is_error && out.structured_output) return { kind: 'ok', cost, data: out.structured_output, usage: out.usage };
  if (/(usage|session|weekly|rate).{0,20}limit|limit.{0,30}reset|overloaded/i.test(text)) return { kind: 'limit', cost, message: text.trim().slice(0, 300) };
  return { kind: 'error', cost, message: (text.trim() || out?.subtype || `çıkış kodu ${r.code}`).slice(0, 500) };
}

const bin = () => process.env.CLAUDE_BIN ?? 'claude';

export default {
  name: 'claude',
  async check() {
    const r = await run(bin(), ['--version']);
    return { ok: r.code === 0, detail: r.stdout.trim() || r.stderr.trim() };
  },

  /** Claude Code'u aşamaya göre yetki, model ve bütçeyle çalıştırır. `cfg`: { model, budgetUsd }. */
  async run(stage, { project, cfg, cwd, prompt, addDir, tmpDir }) {
    const canEdit = stage !== 'analyze';
    const rtk = fs.existsSync(path.join(project.rtkDir, process.platform === 'win32' ? 'rtk.exe' : 'rtk')) ? project.rtkDir : null;
    const systemFile = path.join(tmpDir, `${stage}-system.md`);
    const settingsFile = path.join(tmpDir, 'claude-settings.json');
    writeFileAtomic(systemFile, systemPrompt(stage, project));
    writeFileAtomic(settingsFile, JSON.stringify({
      attribution: { commit: '', pr: '' },
      ...(rtk ? { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }] } } : {}),
    }));

    const { test, lint, build, allow = [] } = project.commands;
    const args = [
      '-p', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMAS[stage]),
      ...(cfg.model ? ['--model', cfg.model] : []), ...(cfg.budgetUsd ? ['--max-budget-usd', String(cfg.budgetUsd)] : []),
      '--append-system-prompt-file', systemFile, '--settings', settingsFile,
      // Kullanıcının kişisel ayarları, eklentileri ve MCP bağlantıları bu oturumlara girmez.
      '--setting-sources', 'project', '--strict-mcp-config', '--plugin-dir', PLUGIN,
      '--permission-mode', canEdit ? 'acceptEdits' : 'dontAsk',
      '--tools', ['Read', 'Grep', 'Glob', 'Bash', 'Skill', ...(canEdit ? ['Edit', 'Write'] : [])].join(','),
      // Read bilerek listede yok: izinsiz okuma yalnızca repo ve kart klasöründe geçerli kalsın.
      '--allowedTools', ['Skill', ...bashRules(canEdit ? [test, lint, build, ...allow].filter(Boolean) : [])].join(','),
      '--no-session-persistence',
      ...(addDir ? ['--add-dir', addDir] : []),
    ];
    const r = await run(bin(), args, {
      cwd, input: prompt, timeoutMs: project.limits.stageMinutes * 60_000,
      env: safeEnv(project.passEnv, rtk ? [rtk] : [], KEEP),
    });
    return parseResult(r);
  },
};
