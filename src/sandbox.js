import { run, safeEnv } from './util.js';

/**
 * Projenin kurulum ve test komutunu Docker kapsayıcısında çalıştırmak için `docker run` argümanları.
 * Depo /work olarak bağlanır; kapsayıcı yalnızca izin verilen ortam değişkenlerini görür.
 */
export function dockerArgs({ image, network = 'bridge' }, cwd, command, envNames = []) {
  return ['run', '--rm', '--network', network, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '-v', `${cwd}:/work`, '-w', '/work', ...envNames.flatMap((n) => ['-e', n]), image, 'sh', '-c', command];
}

/** Komut çalıştırıcı üretir: sandbox kapalıysa eskisi gibi doğrudan, docker ise kapsayıcıda. */
export function makeCommandRunner(project, cwd) {
  const timeoutMs = project.limits.testMinutes * 60_000;
  const env = safeEnv(project.passEnv);
  if (project.sandbox?.type !== 'docker') return (cmd, dir = cwd) => run(cmd, [], { cwd: dir, shell: true, timeoutMs, env });
  const names = (project.passEnv ?? []).filter((n) => env[n] !== undefined);
  return (cmd, dir = cwd) => run('docker', dockerArgs(project.sandbox, dir, cmd, names), { timeoutMs, env: { ...env, ...Object.fromEntries(names.map((n) => [n, env[n]])) } });
}
