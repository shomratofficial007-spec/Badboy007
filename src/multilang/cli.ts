#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { SampleKind } from './types.ts';
import { LanguageConfigError, loadLanguagesConfig } from './config.ts';
import { LanguageDetectionError, LanguageRouter } from './router.ts';
import { runPipeline } from './pipeline.ts';

const USAGE = `Badboy AI multi-language pipeline

Usage:
  node src/multilang/cli.ts <command> [options]

Commands:
  list                              List every registered language
  check                             Validate the registry and every sample
  detect  --lang <id> | --file <p> | --source <text>
  validate --lang <id> --file <p> [--json]
  sample  --lang <id> [--kind hello|function]
  plan    --lang <id> [--file <p>] [--stages build,run]
  run     --lang <id> --file <p> [--mode auto|local|docker|plan]
                                   [--stages build,run] [--allow-network] [--keep]

Options:
  --json          Print machine-readable JSON
  --help          Show this help
`;

interface ParsedArgs {
  command: string;
  values: Map<string, string>;
  flags: Set<string>;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.flags.has('help') || !args.command) {
    process.stdout.write(USAGE);
    return args.command ? 0 : 2;
  }

  const json = args.flags.has('json');
  const config = await loadLanguagesConfig();
  const router = new LanguageRouter(config);

  switch (args.command) {
    case 'list': {
      if (json) {
        printJson(
          config.languages.map((language) => ({
            id: language.id,
            name: language.name,
            family: language.family,
            status: language.status,
            extensions: language.extensions,
            fallback: language.fallback.order,
            docker: language.docker.image || null,
          })),
        );
        return 0;
      }
      for (const language of config.languages) {
        process.stdout.write(
          `${language.id.padEnd(13)} ${language.family.padEnd(10)} ${language.status.padEnd(12)} ` +
            `${language.extensions.join(', ').padEnd(18)} fallback: ${language.fallback.order.join('>') || 'none'}\n`,
        );
      }
      process.stdout.write(`\n${config.languages.length} languages\n`);
      return 0;
    }

    case 'check': {
      const failures: string[] = [];
      for (const language of config.languages) {
        const adapter = router.adapter(language.id);
        for (const kind of ['hello', 'function'] as SampleKind[]) {
          const result = adapter.validate(adapter.sample(kind));
          if (!result.ok) {
            failures.push(
              `${language.id}/${kind}: ${result.diagnostics
                .filter((item) => item.severity === 'error')
                .map((item) => `${item.code} ${item.message}`)
                .join('; ')}`,
            );
          }
        }
        const extension = language.extensions[0];
        if (extension && router.findByExtension(`sample${extension}`)?.id !== language.id) {
          failures.push(`${language.id}: extension ${extension} does not round-trip through the router`);
        }
      }
      if (json) {
        printJson({ ok: failures.length === 0, languages: config.languages.length, failures });
      } else if (failures.length === 0) {
        process.stdout.write(`OK: ${config.languages.length} languages, registry valid, all samples validate\n`);
      } else {
        process.stderr.write(`${failures.join('\n')}\n`);
      }
      return failures.length === 0 ? 0 : 1;
    }

    case 'detect': {
      const source = await readSource(args);
      const detection = router.detect({
        ...(args.values.has('lang') ? { explicitLanguage: args.values.get('lang') } : {}),
        ...(args.values.has('file') ? { filename: args.values.get('file') } : {}),
        ...(source !== undefined ? { source } : {}),
      });
      if (json) printJson(detection);
      else {
        process.stdout.write(`${detection.language} (${Math.round(detection.confidence * 100)}%) — ${detection.reason}\n`);
      }
      return 0;
    }

    case 'validate':
    case 'sample': {
      const id = required(args, 'lang');
      const adapter = router.adapter(id);
      if (args.command === 'sample') {
        const kind = ((args.values.get('kind') ?? 'hello') as SampleKind);
        if (kind !== 'hello' && kind !== 'function') throw new UsageError(`Unknown sample kind "${kind}"`);
        process.stdout.write(adapter.sample(kind));
        return 0;
      }
      const source = (await readSource(args)) ?? required(args, 'source');
      const result = adapter.validate(source);
      if (json) {
        printJson({ language: router.get(id).id, ...result });
      } else {
        for (const item of result.diagnostics) {
          const location = item.line ? `:${item.line}${item.column ? `:${item.column}` : ''}` : '';
          process.stdout.write(
            `${item.severity.toUpperCase()} ${item.code}${location} — ${item.message}` +
              `${item.hint ? `\n    hint: ${item.hint}` : ''}\n`,
          );
        }
        process.stdout.write(result.ok ? 'valid\n' : 'invalid\n');
      }
      return result.ok ? 0 : 1;
    }

    case 'plan':
    case 'run': {
      const id = required(args, 'lang');
      const filename = args.values.get('file');
      const source = await readSource(args);
      const stages = parseStages(args.values.get('stages'));
      const report = await runPipeline(
        {
          language: id,
          ...(filename ? { filename } : {}),
          ...(source !== undefined ? { source } : {}),
          ...(stages ? { stages } : {}),
        },
        {
          config,
          mode: args.command === 'plan' ? 'plan' : ((args.values.get('mode') ?? 'auto') as 'auto' | 'local' | 'docker' | 'plan'),
          allowNetwork: args.flags.has('allow-network'),
          keepWorkdir: args.flags.has('keep'),
        },
      );
      if (json) printJson(report);
      else printReport(report);
      return report.ok ? 0 : 1;
    }

    default:
      throw new UsageError(`Unknown command "${args.command}"\n\n${USAGE}`);
  }
}

function printReport(report: Awaited<ReturnType<typeof runPipeline>>): void {
  process.stdout.write(
    `${report.languageName} (${report.language}) — ${report.ok ? 'OK' : 'FAILED'}\n` +
      `detection: ${report.detection.reason}\n`,
  );
  for (const stage of report.stages) {
    process.stdout.write(
      `  ${stage.stage.padEnd(9)} ${stage.status.padEnd(12)} ${String(stage.executor).padEnd(9)} ${stage.durationMs}ms\n`,
    );
    if (stage.argv) process.stdout.write(`    $ ${stage.argv.join(' ')}\n`);
    if (stage.note) process.stdout.write(`    ${stage.note}\n`);
    for (const item of stage.diagnostics) {
      if (item.severity === 'error' || item.severity === 'warning') {
        process.stdout.write(`    ${item.severity.toUpperCase()} ${item.code}: ${item.message}\n`);
      }
    }
  }
  if (report.workdir) process.stdout.write(`workdir: ${report.workdir}\n`);
}

async function readSource(args: ParsedArgs): Promise<string | undefined> {
  if (args.values.has('source')) {
    const value = args.values.get('source');
    return value === '-' ? readStdin() : value;
  }
  if (args.values.has('file')) {
    const path = args.values.get('file');
    if (!path) return undefined;
    return readFile(resolve(path), 'utf8');
  }
  return undefined;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

function required(args: ParsedArgs, name: string): string {
  const value = args.values.get(name);
  if (!value) throw new UsageError(`Missing required --${name}`);
  return value;
}

function parseStages(value: string | undefined): Array<'prepare' | 'build' | 'run' | 'test' | 'lint' | 'syntax'> | undefined {
  if (!value) return undefined;
  const allowed = new Set(['prepare', 'build', 'run', 'test', 'lint', 'syntax']);
  const stages = value.split(',').map((item) => item.trim()).filter(Boolean);
  for (const stage of stages) {
    if (!allowed.has(stage)) throw new UsageError(`Unknown stage "${stage}"`);
  }
  return stages as Array<'prepare' | 'build' | 'run' | 'test' | 'lint' | 'syntax'>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  let command = '';
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item.startsWith('--')) {
      const name = item.slice(2);
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        values.set(name, next);
        index += 1;
      } else {
        flags.add(name);
      }
    } else if (!command) {
      command = item;
    }
  }
  return { command, values, flags };
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

class UsageError extends Error {}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      if (error instanceof UsageError) {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 2;
        return;
      }
      if (error instanceof LanguageDetectionError || error instanceof LanguageConfigError) {
        for (const item of error.diagnostics) {
          process.stderr.write(`${item.severity.toUpperCase()} ${item.code}: ${item.message}\n`);
        }
        process.exitCode = 1;
        return;
      }
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
