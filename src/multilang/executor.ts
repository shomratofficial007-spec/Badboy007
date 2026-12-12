import { spawn } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

import type { CommandResult, Executor, RunOptions } from './types.ts';

const TRUNCATION_MARKER = '\n...[output truncated]';

function appendCapped(current: string, chunk: Buffer, limit: number): string {
  if (current.length >= limit) return current;
  const room = limit - current.length;
  if (chunk.length <= room) return current + chunk.toString('utf8');
  return current + chunk.subarray(0, room).toString('utf8') + TRUNCATION_MARKER;
}

function executableCandidates(binary: string): string[] {
  if (process.platform !== 'win32') return [binary];
  const extensions = (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';');
  return [binary, ...extensions.map((extension) => `${binary}${extension.toLowerCase()}`)];
}

/**
 * Executes trusted argv arrays with no shell. Missing binaries resolve through
 * PATH; the caller is expected to explain installation instructions rather
 * than fabricate a command.
 */
export class LocalExecutor implements Executor {
  private readonly env: NodeJS.ProcessEnv;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.env = env;
  }

  async which(binary: string): Promise<string | null> {
    if (!binary) return null;
    if (binary.includes('/') || (process.platform === 'win32' && binary.includes('\\'))) {
      const absolute = isAbsolute(binary) ? binary : join(process.cwd(), binary);
      return (await isExecutable(absolute)) ? absolute : null;
    }
    const path = this.env.PATH ?? '';
    for (const directory of path.split(delimiter)) {
      if (!directory) continue;
      for (const candidate of executableCandidates(binary)) {
        const full = join(directory, candidate);
        if (await isExecutable(full)) return full;
      }
    }
    return null;
  }

  async run(argv: string[], options: RunOptions): Promise<CommandResult> {
    if (argv.length === 0 || !argv[0]) {
      throw new Error('run() requires a non-empty argv');
    }
    const started = Date.now();
    return new Promise<CommandResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const child = spawn(argv[0], argv.slice(1), {
        cwd: options.cwd,
        env: this.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
      });

      const finish = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode,
          signal,
          stdout,
          stderr,
          timedOut,
          durationMs: Date.now() - started,
        });
      };

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, Math.max(1, options.timeoutMs));

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = appendCapped(stdout, chunk, options.maxOutputBytes);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = appendCapped(stderr, chunk, options.maxOutputBytes);
      });
      child.on('error', (error) => {
        stderr = appendCapped(stderr, Buffer.from(`${error.message}\n`), options.maxOutputBytes);
        finish(127, null);
      });
      child.on('close', (code, signal) => finish(code, signal));

      if (options.stdin !== undefined && options.stdin !== null) {
        child.stdin?.end(options.stdin);
      } else {
        child.stdin?.end();
      }
    });
  }
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
