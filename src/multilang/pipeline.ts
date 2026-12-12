import { access, constants, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

import type {
  AdapterContext,
  CommandSpec,
  ConfigStage,
  Diagnostic,
  Executor,
  ExecutorKind,
  LanguageAdapter,
  LanguageConfig,
  LanguagesConfig,
  PipelineInput,
  PipelineOptions,
  PipelineReport,
  StageResult,
  StageStatus,
  ToolchainProbe,
  TranspileResult,
} from './types.ts';
import { loadLanguagesConfig } from './config.ts';
import { LanguageDetectionError, LanguageRouter } from './router.ts';
import { LocalExecutor } from './executor.ts';
import { dockerNetworkRequired, dockerRunArgv } from './docker.ts';
import { makeDiagnostic } from './adapters/helpers.ts';

const DEFAULT_STAGES: ConfigStage[] = ['build', 'run'];

/**
 * Runs generate -> validate -> build -> run -> test for one language.
 *
 * The pipeline never fabricates a command: when a registry entry has no
 * command for a stage, or the required binary/image is missing, the stage is
 * reported as `unsupported` together with the documented install link.
 */
export async function runPipeline(
  input: PipelineInput,
  options: PipelineOptions = {},
): Promise<PipelineReport> {
  const config = options.config ?? (await loadLanguagesConfig());
  const router = new LanguageRouter(config);
  const source = input.source ?? '';
  const detection = router.detect({
    ...(input.language ? { explicitLanguage: input.language } : {}),
    ...(input.filename ? { filename: input.filename } : {}),
    ...(source ? { source } : {}),
  });

  const language = router.get(detection.language);
  const adapter = router.adapter(language.id);
  const resolvedSource = input.source ?? adapter.sample('hello');
  const validation = adapter.validate(resolvedSource);
  const diagnostics: Diagnostic[] = [];
  const maxSourceBytes = options.maxSourceBytes ?? config.defaults.maxSourceBytes;
  if (Buffer.byteLength(resolvedSource, 'utf8') > maxSourceBytes) {
    diagnostics.push(
      makeDiagnostic(
        'error',
        'SOURCE_TOO_LARGE',
        `Source exceeds the ${maxSourceBytes}-byte limit`,
      ),
    );
  }
  diagnostics.push(...validation.diagnostics);

  const base = {
    language: language.id,
    languageName: language.name,
    detection,
  };

  if (!validation.ok || diagnostics.some((item) => item.severity === 'error')) {
    return {
      ok: false,
      ...base,
      stages: [
        {
          stage: 'validate',
          status: 'failed',
          executor: 'none',
          durationMs: 0,
          diagnostics,
        },
      ],
      diagnostics,
    };
  }

  const requested = normalizeStages(input.stages, language);
  if (options.mode === 'plan') {
    return {
      ok: true,
      ...base,
      stages: planStages(requested, language),
      diagnostics,
    };
  }

  const executor = options.executor ?? new LocalExecutor();
  const created = !options.workdir;
  const workdir = options.workdir ?? (await mkdtemp(join(tmpdir(), 'badboy-multilang-')));

  try {
    const filename = adapter.filename('hello');
    const sourcePath = join(workdir, filename);
    await mkdir(dirname(sourcePath), { recursive: true });
    await writeFile(sourcePath, resolvedSource, 'utf8');

    const context = createContext({
      workdir,
      config: language,
      source: resolvedSource,
      filename,
      executor,
    });
    for (const [relative, contents] of Object.entries(await adapter.projectFiles?.(context) ?? {})) {
      // Adapter project files are trusted code, but a relative path must
      // never escape the job workdir (e.g. via `../`).
      const root = resolve(workdir);
      const target = resolve(join(root, relative));
      if (target !== root && !target.startsWith(root + sep)) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            'PROJECT_FILE_OUTSIDE_WORKDIR',
            `Skipped project file "${relative}" because it resolves outside the job workdir`,
          ),
        );
        continue;
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, contents, 'utf8');
    }

    const stages: StageResult[] = [
      {
        stage: 'validate',
        status: 'passed',
        executor: 'none',
        durationMs: 0,
        diagnostics,
      },
    ];

    let fatal = false;
    let transpiled: TranspileResult | undefined;
    let transpiledFilename: string | undefined;

    for (const stage of requested) {
      if (fatal) {
        stages.push(skipped(stage, 'skipped', 'Skipped because an earlier required stage failed'));
        continue;
      }
      const result = await runStage(stage, {
        executor,
        options,
        workdir,
        language,
        adapter,
        context,
        defaults: config.defaults,
        filename,
        source: resolvedSource,
        transpiled,
        transpiledFilename,
        onTranspiled: (value, name) => {
          transpiled = value;
          transpiledFilename = name;
        },
      });
      stages.push(result);
      if (result.status === 'failed' && !isOptional(stage, language)) {
        fatal = true;
      } else if (result.status === 'failed') {
        result.diagnostics = result.diagnostics.map((item) =>
          item.severity === 'error' ? { ...item, severity: 'warning' as const } : item,
        );
        result.note = 'Optional stage failed; the required stages can still pass';
      }
    }

    const reportDiagnostics = stages.flatMap((stage) => stage.diagnostics);
    return {
      ok: !fatal,
      ...base,
      stages,
      diagnostics: [...diagnostics, ...reportDiagnostics],
      ...(options.keepWorkdir ? { workdir } : {}),
      ...(transpiled ? { transpiled: { language: transpiled.language, code: transpiled.code } } : {}),
    };
  } finally {
    if (created && !options.keepWorkdir) {
      await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

interface StageRuntime {
  executor: Executor;
  options: PipelineOptions;
  workdir: string;
  language: LanguageConfig;
  adapter: LanguageAdapter;
  context: AdapterContext;
  defaults: LanguagesConfig['defaults'];
  filename: string;
  source: string;
  transpiled: TranspileResult | undefined;
  transpiledFilename: string | undefined;
  onTranspiled: (value: TranspileResult, filename: string) => void;
}

async function runStage(stage: ConfigStage, runtime: StageRuntime): Promise<StageResult> {
  const started = Date.now();
  const specs = commandSpecs(runtime.language, stage);
  if (specs.length === 0) {
    return {
      stage,
      status: 'unsupported',
      executor: 'none',
      durationMs: 0,
      diagnostics: [
        makeDiagnostic(
          'info',
          'NO_COMMAND',
          `The registry has no documented ${stage} command for ${runtime.language.name}`,
          { hint: 'This language is validated locally; run it with its own toolchain if you have one.' },
        ),
      ],
      note: `${runtime.language.name} is validator-only in this registry`,
    };
  }

  // Transpilation-first languages (Quasar, Linguine) compile to a local
  // deterministic subset first, then run through the target runtime.
  let transpileDiagnostics: Diagnostic[] = [];
  if (needsTranspiledFile(specs) && runtime.language.fallback.order.includes('transpile')) {
    if (!runtime.transpiled) {
      if (!runtime.adapter.transpile) {
        return failedStage(
          stage,
          'transpile',
          'The registry requests transpilation but the adapter has no transpiler',
          started,
        );
      }
      const result = runtime.adapter.transpile(runtime.source);
      transpileDiagnostics = result.diagnostics;
      if (!result.ok) {
        return {
          stage,
          status: 'failed',
          executor: 'transpile',
          durationMs: Date.now() - started,
          diagnostics: result.diagnostics,
          note: 'Transpilation rejected the program',
        };
      }
      const target = join(runtime.workdir, transpiledName(runtime.language));
      await writeFile(target, result.code, 'utf8');
      runtime.onTranspiled(result, basename(target));
    }
    runtime.transpiledFilename = transpiledName(runtime.language);
  }

  const transpiled = runtime.transpiled;
  const transpiledFilename = runtime.transpiledFilename;

  const order = runtime.language.fallback.order;
  const executors: ExecutorKind[] = [];

  if (runtime.options.mode !== 'docker' && order.includes('local')) {
    executors.push('local');
  }

  if (
    runtime.options.mode !== 'local' &&
    order.includes('docker') &&
    runtime.language.docker.image &&
    (await runtime.executor.which('docker'))
  ) {
    if (dockerNetworkRequired(runtime.language.docker) && !runtime.options.allowNetwork) {
      return {
        stage,
        status: 'unsupported',
        executor: 'docker',
        durationMs: Date.now() - started,
        diagnostics: [
          ...transpileDiagnostics,
          makeDiagnostic(
            'warning',
            'NETWORK_REQUIRED',
            'The Docker fallback installs packages at runtime; pass allowNetwork/--allow-network to use it',
            { hint: runtime.language.toolchain.install },
          ),
        ],
        note: 'Docker setup needs network access, which the caller did not allow',
      };
    }
    executors.push('docker');
  }

  if (executors.length === 0) {
    return {
      stage,
      status: 'unsupported',
      executor: order.includes('docker') ? 'docker' : 'local',
      durationMs: Date.now() - started,
      diagnostics: [
        ...transpileDiagnostics,
        makeDiagnostic(
          'warning',
          'TOOLCHAIN_UNAVAILABLE',
          `${runtime.language.name} cannot run ${stage} on this host`,
          {
            hint: `Install ${runtime.language.toolchain.binaries.join(', ')}: ${runtime.language.toolchain.install}`,
          },
        ),
      ],
      note: 'Neither the local toolchain nor an allowed Docker fallback is available',
    };
  }

  let missingBinary: string | undefined;

  for (const kind of executors) {
    const container = kind === 'docker';
    const prepared: string[][] = [];
    let missing: string | undefined;

    // An adapter may override the registry command for this stage (for
    // example Objective-C platform flags) or veto it entirely (for example
    // Solidity `run` without a test function must be unsupported, never a
    // vacuous `forge test` pass). `null` means "no command on this target";
    // the next executor kind still gets its own chance to resolve one.
    let effectiveSpecs = specs;
    let resolved: CommandSpec | null | undefined;
    if (
      runtime.adapter.resolveCommand &&
      (stage === 'build' || stage === 'run' || stage === 'test')
    ) {
      resolved = await runtime.adapter.resolveCommand(stage, {
        ...runtime.context,
        executionTarget: kind,
      });
      if (resolved === null) {
        if (kind !== executors[executors.length - 1]) continue;
        return {
          stage,
          status: 'unsupported',
          executor: 'none',
          durationMs: Date.now() - started,
          diagnostics: [
            ...transpileDiagnostics,
            makeDiagnostic(
              'info',
              'NO_COMMAND',
              `The ${runtime.language.name} adapter provides no ${stage} command for this target`,
              { hint: 'This is reported as unsupported instead of running a substitute command.' },
            ),
          ],
          note: `No ${stage} command exists for this program on this target`,
        };
      }
      if (resolved) effectiveSpecs = [resolved];
    }

    // Ruby: prefer `bundle exec` when the workdir has a Gemfile and the
    // bundler binary is available (registry `runWithBundler`).
    if (stage === 'run' && !resolved) {
      const bundlerSpec = await bundlerRunSpec(runtime, kind);
      if (bundlerSpec) effectiveSpecs = [bundlerSpec];
    }

    for (const spec of effectiveSpecs) {
      const expanded = await expandArgv(spec.argv, {
        workdir: runtime.workdir,
        filename: runtime.filename,
        transpiledFilename,
        container,
      });
      if (!container) {
        const resolved = await resolveLocalExecutable(expanded, runtime.executor, runtime.workdir);
        if (!resolved) {
          missing = expanded[0] ?? 'unknown';
          break;
        }
        prepared.push(resolved);
      } else {
        prepared.push(expanded);
      }
    }

    if (missing) {
      missingBinary = missing;
      continue;
    }

    let lastCommand: string[] = [];
    let lastResult: Awaited<ReturnType<Executor['run']>> | undefined;
    for (let index = 0; index < prepared.length; index += 1) {
      const argv = prepared[index];
      const command = container
        ? dockerRunArgv({
            image: runtime.language.docker.image,
            setup: runtime.language.docker.setup,
            network: runtime.options.allowNetwork === true && dockerNetworkRequired(runtime.language.docker),
            cwd: runtime.workdir,
            argv,
          })
        : argv;
      const spec = effectiveSpecs[index];
      lastCommand = command;
      lastResult = await runtime.executor.run(command, {
        cwd: runtime.workdir,
        timeoutMs: spec.timeoutMs ?? runtime.options.timeoutMs ?? runtime.defaults.timeoutMs,
        maxOutputBytes: runtime.options.maxOutputBytes ?? runtime.defaults.maxOutputBytes,
        ...(spec.stdin !== undefined ? { stdin: spec.stdin } : {}),
        ...(container && runtime.options.allowNetwork ? { network: true } : {}),
      });

      if (lastResult.exitCode === 0) continue;

      const failure = lastResult.timedOut ? 'TIMEOUT' : 'STAGE_FAILED';
      return {
        stage,
        status: 'failed',
        executor: kind,
        argv: command,
        exitCode: lastResult.exitCode,
        stdout: lastResult.stdout,
        stderr: lastResult.stderr,
        durationMs: Date.now() - started,
        diagnostics: [
          ...transpileDiagnostics,
          makeDiagnostic(
            'error',
            failure,
            lastResult.timedOut
              ? `${stage} timed out after ${lastResult.durationMs}ms`
              : `${stage} exited with code ${lastResult.exitCode ?? 'null'}`,
            { hint: lastResult.stderr.trim().split(/\r?\n/).slice(0, 3).join('\n') || undefined },
          ),
        ],
      };
    }

    return {
      stage,
      status: 'passed',
      executor: kind,
      argv: lastCommand,
      exitCode: lastResult?.exitCode ?? 0,
      stdout: lastResult?.stdout ?? '',
      stderr: lastResult?.stderr ?? '',
      durationMs: Date.now() - started,
      diagnostics: transpileDiagnostics,
      ...(transpiled ? { note: `Transpiled from ${runtime.language.name} to ${transpiled.language}` } : {}),
    };
  }

  // Every local binary was missing; report the documented install path.
  return {
    stage,
    status: 'unsupported',
    executor: executors.includes('local') ? 'local' : 'docker',
    durationMs: Date.now() - started,
    diagnostics: [
      ...transpileDiagnostics,
      makeDiagnostic(
        'warning',
        'TOOLCHAIN_UNAVAILABLE',
        `${runtime.language.name} cannot run ${stage} on this host`,
        {
          hint: missingBinary
            ? `Install ${runtime.language.toolchain.binaries.join(', ')}: ${runtime.language.toolchain.install}`
            : runtime.language.toolchain.install,
        },
      ),
    ],
    note: missingBinary ? `The required binary "${missingBinary}" is not on PATH` : undefined,
  };
}

function planStages(stages: ConfigStage[], language: LanguageConfig): StageResult[] {
  const planned: StageResult[] = [
    { stage: 'validate', status: 'passed', executor: 'none', durationMs: 0, diagnostics: [] },
  ];
  const executor = language.fallback.order[0] === 'transpile'
    ? 'transpile'
    : language.fallback.order[0] === 'docker'
      ? 'docker'
      : 'local';
  for (const stage of stages) {
    const specs = commandSpecs(language, stage);
    if (specs.length === 0) {
      planned.push({
        stage,
        status: 'unsupported',
        executor: 'none',
        durationMs: 0,
        diagnostics: [
          makeDiagnostic(
            'info',
            'NO_COMMAND',
            `No documented ${stage} command for ${language.name}; validation only`,
          ),
        ],
      });
      continue;
    }
    planned.push({
      stage,
      status: 'skipped',
      executor,
      argv: specs[0].argv,
      durationMs: 0,
      diagnostics: [],
      note: `Plan: ${specs.map((spec) => spec.argv.map(shellish).join(' ')).join(' && ')}`,
    });
  }
  return planned;
}

function createContext(input: {
  workdir: string;
  config: LanguageConfig;
  source: string;
  filename: string;
  executor: Executor;
}): AdapterContext {
  const cache = new Map<string, Promise<ToolchainProbe>>();
  const probe = (binary: string): Promise<ToolchainProbe> => {
    let pending = cache.get(binary);
    if (!pending) {
      pending = (async () => {
        const path = await input.executor.which(binary);
        return path
          ? { binary, available: true, path }
          : { binary, available: false, error: 'not found on PATH' };
      })();
      cache.set(binary, pending);
    }
    return pending;
  };
  return {
    cwd: input.workdir,
    platform: process.platform,
    config: input.config,
    source: input.source,
    filename: input.filename,
    probeToolchain: async () => {
      const probes = await Promise.all(input.config.toolchain.binaries.map(probe));
      return new Map(probes.map((item) => [item.binary, item]));
    },
    fileExists: async (relativePath: string) => {
      try {
        await access(isAbsolute(relativePath) ? relativePath : join(input.workdir, relativePath), constants.F_OK);
        return true;
      } catch {
        return false;
      }
    },
  };
}

interface ExpandInput {
  workdir: string;
  filename: string;
  transpiledFilename?: string;
  container: boolean;
}

async function expandArgv(argv: string[], input: ExpandInput): Promise<string[]> {
  const path = (value: string): string => (input.container ? value : join(input.workdir, value));
  const outName = `out/${basename(input.filename).replace(/\.[^.]+$/, '')}`;
  await mkdir(join(input.workdir, 'out'), { recursive: true });
  return argv.map((part) =>
    part
      .replaceAll('{file}', path(input.filename))
      .replaceAll('{out}', path(outName))
      .replaceAll('{project}', input.container ? '.' : input.workdir)
      .replaceAll('{dir}', input.container ? '.' : input.workdir)
      .replaceAll('{transpiled}', path(input.transpiledFilename ?? 'main.py')),
  );
}

async function resolveLocalExecutable(
  argv: string[],
  executor: Executor,
  workdir: string,
): Promise<string[] | null> {
  const [head, ...rest] = argv;
  if (!head) return null;
  if (isAbsolute(head)) {
    try {
      await access(head, constants.X_OK);
      return [head, ...rest];
    } catch {
      return null;
    }
  }
  if (head.includes('/') || head.includes('\\')) {
    const absolute = join(workdir, head);
    try {
      await access(absolute, constants.X_OK);
      return [absolute, ...rest];
    } catch {
      return null;
    }
  }
  const resolved = await executor.which(head);
  return resolved ? [resolved, ...rest] : null;
}

function commandSpecs(language: LanguageConfig, stage: ConfigStage): CommandSpec[] {
  const value = language.commands[stage];
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function needsTranspiledFile(commands: CommandSpec[]): boolean {
  return commands.some((spec) => spec.argv.some((part) => part.includes('{transpiled}')));
}

function transpiledName(language: LanguageConfig): string {
  return language.fallback.transpileTo === 'python' ? 'main.py' : 'main.transpiled';
}

/**
 * Registry `runWithBundler`: use the bundler argv only when every required
 * project file exists in the workdir and (for local runs) every required
 * binary is on PATH. Inside Docker the image provides the binary, so only
 * the project files are checked.
 */
async function bundlerRunSpec(runtime: StageRuntime, kind: ExecutorKind): Promise<CommandSpec | null> {
  const bundler = runtime.language.runWithBundler;
  if (!bundler || bundler.argv.length === 0) return null;
  for (const entry of bundler.requires) {
    if (await runtime.context.fileExists(entry)) continue;
    // `Gemfile` has no dot or slash, so classify by shape: capitalised or
    // path-like entries are project files, the rest are binary names.
    const looksLikeFile = entry.includes('/') || entry.includes('.') || /^[A-Z]/.test(entry);
    if (looksLikeFile) return null;
    if (kind === 'local' && !(await runtime.executor.which(entry))) return null;
    // Inside Docker the image is trusted to provide the binary.
  }
  if (kind === 'local' && !(await runtime.executor.which(bundler.argv[0]))) return null;
  return { argv: bundler.argv };
}

function normalizeStages(stages: PipelineInput['stages'], language: LanguageConfig): ConfigStage[] {
  const result: ConfigStage[] = [];
  for (const stage of stages ?? []) {
    if (stage === 'generate') continue;
    if (!result.includes(stage as ConfigStage)) result.push(stage as ConfigStage);
  }
  const effective = result.length > 0 ? result : [...DEFAULT_STAGES];
  // A registry `prepare` command (Pkg.instantiate, dependency setup) must run
  // before the stage that depends on it; it is never silently skipped.
  if (
    !effective.includes('prepare') &&
    effective.some((stage) => stage === 'syntax' || stage === 'build' || stage === 'run' || stage === 'test') &&
    commandSpecs(language, 'prepare').length > 0
  ) {
    effective.unshift('prepare');
  }
  return effective;
}

function isOptional(stage: ConfigStage, language: LanguageConfig): boolean {
  return language.optional.includes(stage);
}

function skipped(
  stage: ConfigStage,
  status: StageStatus,
  note: string,
): StageResult {
  return { stage, status, executor: 'none', durationMs: 0, diagnostics: [], note };
}

function failedStage(
  stage: ConfigStage,
  executor: ExecutorKind,
  message: string,
  started: number,
): StageResult {
  return {
    stage,
    status: 'failed',
    executor,
    durationMs: Date.now() - started,
    diagnostics: [makeDiagnostic('error', 'TRANSPILE_UNAVAILABLE', message)],
  };
}

function shellish(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./{}-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export { LanguageDetectionError };
