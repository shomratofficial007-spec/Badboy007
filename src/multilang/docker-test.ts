#!/usr/bin/env node
/**
 * Real Docker execution test for the multi-language pipeline.
 *
 * This is intentionally separate from the vitest suite (which uses fake
 * executors): it runs the hello sample of each selected language inside a
 * real container through `runPipeline(..., { mode: 'docker' })`.
 *
 * Usage:
 *   node --experimental-strip-types src/multilang/docker-test.ts [lang ...]
 *   node --experimental-strip-types src/multilang/docker-test.ts --fast
 *   node --experimental-strip-types src/multilang/docker-test.ts --all
 *   pnpm multilang:docker-test -- bash lua
 *
 * Exit codes: 0 = every selected language passed, 1 = a language failed,
 * 2 = Docker is unavailable or the arguments are invalid.
 *
 * Prerequisites: Docker CLI on PATH and a running Docker daemon
 * (`docker info` must succeed). Network is needed to pull images, and for
 * languages whose registry entry installs packages in the container.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { LanguageConfig, LanguagesConfig, PipelineReport } from './types.ts';
import { loadLanguagesConfig } from './config.ts';
import { dockerNetworkRequired } from './docker.ts';
import { LocalExecutor } from './executor.ts';
import { runPipeline } from './pipeline.ts';

export const FAST_DOCKER_LANGUAGES = ['bash', 'lua', 'ruby', 'quasar', 'linguine'] as const;

export class DockerTestUsageError extends Error {}

export function dockerLanguages(config: LanguagesConfig): LanguageConfig[] {
  return config.languages.filter(
    (language) => language.fallback.order.includes('docker') && language.docker.image.trim() !== '',
  );
}

export function selectDockerLanguages(config: LanguagesConfig, requested: string[]): LanguageConfig[] {
  const docker = dockerLanguages(config);
  const byId = new Map(docker.map((language) => [language.id, language]));
  const known = new Map(config.languages.map((language) => [language.id, language]));

  if (requested.length === 0 || requested.includes('--fast')) {
    return FAST_DOCKER_LANGUAGES.map((id) => byId.get(id)).filter(
      (language): language is LanguageConfig => language !== undefined,
    );
  }
  if (requested.includes('--all')) {
    if (requested.length > 1) {
      throw new DockerTestUsageError('--all cannot be combined with language ids');
    }
    return docker;
  }
  return requested.map((id) => {
    const language = byId.get(id);
    if (language) return language;
    if (known.has(id)) {
      throw new DockerTestUsageError(
        `"${id}" has no Docker fallback in the registry; it can only run with a locally installed toolchain`,
      );
    }
    throw new DockerTestUsageError(
      `Unknown language "${id}". Docker-testable: ${docker.map((item) => item.id).join(', ')}`,
    );
  });
}

interface Assessment {
  ok: boolean;
  detail: string;
}

export function assessDockerReport(language: LanguageConfig, report: PipelineReport): Assessment {
  const byStage = new Map(report.stages.map((stage) => [stage.stage, stage]));
  const build = byStage.get('build');
  const run = byStage.get('run');
  const describe = (name: string, status: string | undefined): string => `${name}=${status ?? 'missing'}`;

  // A Solidity contract has no standalone process: `build` passing is the
  // real check, and `run` is honestly unsupported without a test function.
  if (language.id === 'solidity') {
    return {
      ok: build?.status === 'passed',
      detail: `${describe('build', build?.status)}, ${describe('run', run?.status)} (run unsupported expected)`,
    };
  }

  const hasBuildCommand = Boolean(language.commands.build);
  const ok = run?.status === 'passed' && (!hasBuildCommand || build?.status === 'passed');
  const stdout = (run?.stdout ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
  return {
    ok,
    detail: [
      describe('build', build?.status),
      describe('run', run?.status),
      stdout ? `stdout="${stdout}"` : '',
    ]
      .filter(Boolean)
      .join(', '),
  };
}

async function preflightDocker(executor: LocalExecutor): Promise<void> {
  const dockerPath = await executor.which('docker');
  if (!dockerPath) {
    throw new DockerTestUsageError(
      'Docker CLI not found on PATH. Install Docker Engine (Linux) or Docker Desktop (Windows/macOS), then re-run.',
    );
  }
  const info = await executor.run(['docker', 'info', '--format', '{{.ServerVersion}}'], {
    cwd: process.cwd(),
    timeoutMs: 15_000,
    maxOutputBytes: 4096,
  });
  if (info.exitCode !== 0) {
    throw new DockerTestUsageError(
      'Docker daemon is not reachable (`docker info` failed). Start Docker Engine / Docker Desktop and re-run.',
    );
  }
}

async function main(argv: string[]): Promise<number> {
  const requested = argv.filter((value) => !value.startsWith('-') || value === '--all' || value === '--fast');
  const unknownFlags = argv.filter((value) => value.startsWith('-') && value !== '--all' && value !== '--fast');
  if (unknownFlags.length > 0) {
    throw new DockerTestUsageError(`Unknown option(s): ${unknownFlags.join(', ')} (supported: --all, --fast)`);
  }

  const config = await loadLanguagesConfig();
  const selected = selectDockerLanguages(config, requested);
  const executor = new LocalExecutor();
  await preflightDocker(executor);

  const timeoutMs = Number(process.env.MULTILANG_DOCKER_TIMEOUT_MS ?? 900_000);
  process.stdout.write(
    `Docker execution test: ${selected.length} language(s): ${selected.map((l) => l.id).join(', ')}\n`,
  );

  let passed = 0;
  const failures: string[] = [];
  for (const language of selected) {
    const report = await runPipeline(
      { language: language.id, stages: ['build', 'run'] },
      {
        config,
        mode: 'docker',
        executor,
        timeoutMs,
        allowNetwork: dockerNetworkRequired(language.docker),
      },
    );
    const assessment = assessDockerReport(language, report);
    if (assessment.ok) {
      passed += 1;
      process.stdout.write(`PASS ${language.id.padEnd(12)} ${assessment.detail}\n`);
    } else {
      failures.push(language.id);
      process.stdout.write(`FAIL ${language.id.padEnd(12)} ${assessment.detail}\n`);
      for (const stage of report.stages) {
        if (stage.status === 'failed' && stage.stderr) {
          process.stdout.write(`  ${stage.stage} stderr: ${stage.stderr.trim().split(/\r?\n/).slice(0, 3).join(' | ')}\n`);
        }
      }
    }
  }

  process.stdout.write(
    `\n${passed}/${selected.length} passed${failures.length ? `; failed: ${failures.join(', ')}` : ''}\n`,
  );
  return failures.length === 0 ? 0 : 1;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      if (error instanceof DockerTestUsageError) {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 2;
        return;
      }
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
