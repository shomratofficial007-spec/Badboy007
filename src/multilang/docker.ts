import type { DockerConfig } from './types.ts';

export interface DockerInvocation {
  image: string;
  setup: string[][];
  network: boolean;
  cwd: string;
  argv: string[];
}

/** POSIX single-quote escaping for trusted argv elements. */
export function shellQuote(value: string): string {
  if (value === '') return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildDockerScript(invocation: DockerInvocation): string {
  const lines = ['set -eu'];
  for (const setup of invocation.setup) {
    if (setup.length === 0) continue;
    lines.push(setup.map(shellQuote).join(' '));
  }
  lines.push(`exec ${invocation.argv.map(shellQuote).join(' ')}`);
  return lines.join('\n');
}

/**
 * Build a `docker run` argv. The host workdir is mounted at /work and never
 * written outside that mount. Network is denied unless explicitly requested
 * by both the registry and the caller.
 */
export function dockerRunArgv(invocation: DockerInvocation): string[] {
  const args = [
    'docker',
    'run',
    '--rm',
    '--init',
    '--network',
    invocation.network ? 'bridge' : 'none',
    '--mount',
    `type=bind,src=${invocation.cwd},dst=/work`,
    '--workdir',
    '/work',
  ];
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const gid = typeof process.getgid === 'function' ? process.getgid() : undefined;
  if (invocation.setup.length === 0 && uid !== undefined && gid !== undefined) {
    args.push('--user', `${uid}:${gid}`);
  }
  args.push(invocation.image, 'sh', '-lc', buildDockerScript(invocation));
  return args;
}

export function dockerNetworkRequired(config: DockerConfig): boolean {
  return config.network || config.setup.some((argv) => argv.some((part) => /\b(apt-get|apk|npm|pip|cargo|git)\b/.test(part)));
}
