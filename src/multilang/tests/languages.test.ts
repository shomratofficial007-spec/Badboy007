import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { CommandResult, Executor, RunOptions, SampleKind } from '../types.ts';
import { loadLanguagesConfig, parseLanguagesConfig, LanguageConfigError } from '../config.ts';
import { LanguageRouter } from '../router.ts';
import { runPipeline } from '../pipeline.ts';
import { dockerRunArgv, shellQuote } from '../docker.ts';

const config = await loadLanguagesConfig();
const router = new LanguageRouter(config);

const EXPECTED_LANGUAGES = [
  'csharp',
  'ruby',
  'solidity',
  'bash',
  'r',
  'julia',
  'objective-c',
  'lua',
  'synoema',
  'turn',
  'quasar',
  'lume',
  'linguine',
  'gleam',
  'moonbit',
  'sleight',
  'glp',
  'qasida',
  'ion',
  'pluto',
  'vale',
  'hylo',
  'jai',
  'hare',
  'zen-c',
  'hoon',
];

class RecordingExecutor implements Executor {
  readonly calls: string[][] = [];
  private readonly bins: Record<string, string>;
  private readonly exitCode: number;

  constructor(bins: Record<string, string>, exitCode = 0) {
    this.bins = bins;
    this.exitCode = exitCode;
  }

  async which(binary: string): Promise<string | null> {
    return this.bins[binary] ?? null;
  }

  async run(argv: string[], _options: RunOptions): Promise<CommandResult> {
    this.calls.push(argv);
    return {
      exitCode: this.exitCode,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      durationMs: 1,
    };
  }
}

async function fakeBins(names: string[]): Promise<{ dir: string; bins: Record<string, string> }> {
  const dir = await mkdtemp(join(tmpdir(), 'badboy-bins-'));
  const bins: Record<string, string> = {};
  for (const name of names) {
    const path = join(dir, name);
    await writeFile(path, '#!/bin/sh\nexit 0\n', 'utf8');
    await chmod(path, 0o755);
    bins[name] = path;
  }
  return { dir, bins };
}

describe('language registry', () => {
  it('contains every requested language exactly once', () => {
    expect(config.version).toBe(1);
    const ids = config.languages.map((language) => language.id);
    expect(ids).toEqual(EXPECTED_LANGUAGES);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('claims unique extensions and documents every language', () => {
    const seen = new Map<string, string>();
    for (const language of config.languages) {
      expect(language.docs.length).toBeGreaterThan(0);
      expect(language.toolchain.binaries.length).toBeGreaterThan(0);
      expect(language.fallback.order.length).toBeGreaterThan(0);
      for (const extension of language.extensions) {
        expect(seen.has(extension), `${extension} duplicated`).toBe(false);
        seen.set(extension, language.id);
      }
    }
  });

  it('requires a Docker image whenever docker is in the fallback order', () => {
    for (const language of config.languages) {
      if (language.fallback.order.includes('docker')) {
        expect(language.docker.image, `${language.id} docker image`).toMatch(/\S/);
      }
    }
  });

  it('keeps closed-source or research languages validator-only', () => {
    for (const id of ['glp', 'ion', 'jai', 'hoon']) {
      const language = router.get(id);
      expect(language.fallback.order).toEqual(['local']);
      expect(Object.keys(language.commands)).toHaveLength(0);
    }
    // Archived or source-only toolchains document real commands but publish no
    // managed image, so the pipeline only runs them when the CLI is installed.
    for (const id of ['vale', 'hylo', 'pluto']) {
      const language = router.get(id);
      expect(language.fallback.order).toEqual(['local']);
      expect(language.docker.image).toBe('');
    }
  });
});

describe('samples', () => {
  for (const language of config.languages) {
    it(`${language.id} hello and function samples validate`, () => {
      const adapter = router.adapter(language.id);
      for (const kind of ['hello', 'function'] as SampleKind[]) {
        const sample = adapter.sample(kind);
        const result = adapter.validate(sample);
        const errors = result.diagnostics.filter((item) => item.severity === 'error');
        expect(errors, `${language.id}/${kind}: ${JSON.stringify(errors)}`).toEqual([]);
        expect(result.ok).toBe(true);
      }
      const filename = adapter.filename('hello');
      const extension = language.extensions.find((item) => filename.endsWith(item));
      expect(extension, `${language.id} filename ${filename}`).toBeDefined();
    });

    it(`${language.id} routes by filename`, () => {
      const child = router.adapter(language.id);
      const filename = child.filename('hello');
      expect(router.detect({ filename }).language).toBe(language.id);
      for (const extension of language.extensions) {
        expect(router.findByExtension(`sample${extension}`)?.id).toBe(language.id);
      }
    });
  }
});

describe('routing aliases', () => {
  const aliases: Array<[string, string]> = [
    ['c#', 'csharp'],
    ['dotnet', 'csharp'],
    ['objc', 'objective-c'],
    ['shell', 'bash'],
    ['jl', 'julia'],
    ['sno', 'synoema'],
    ['gl', 'gleam'],
    ['mbt', 'moonbit'],
    ['sl', 'sleight'],
    ['fg', 'qasida'],
    ['plt', 'pluto'],
    ['zc', 'zen-c'],
    ['urbit', 'hoon'],
  ];

  for (const [alias, id] of aliases) {
    it(`resolves ${alias} to ${id}`, () => {
      expect(router.detect({ explicitLanguage: alias }).language).toBe(id);
    });
  }
});

describe('targeted validators', () => {
  it('Gleam rejects io.println without its import', () => {
    const result = router.adapter('gleam').validate('pub fn main() {\n  io.println("hi")\n}\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('GLEAM_MISSING_IO_IMPORT');
  });

  it('MoonBit warns about an empty main parameter list', () => {
    const result = router.adapter('moonbit').validate('fn main() {\n  println("hi")\n}\n');
    expect(result.ok).toBe(true);
    expect(result.diagnostics.map((item) => item.code)).toContain('MOONBIT_MAIN_PARENS');
  });

  it('Sleight requires explicit multiplicities', () => {
    const result = router.adapter('sleight').validate('(def-fns _ $ (add : (Nat) -> (Nat)) (add 1))\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('SLEIGHT_MULTIPLICITY');
  });

  it('GLP rejects a clause with an empty body', () => {
    const result = router.adapter('glp').validate('add(X, Y, Z) :-\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('GLP_EMPTY_BODY');
  });

  it('Qasida requires fn main', () => {
    const result = router.adapter('qasida').validate('fn add(a: int, b: int) -> int {\n  return a + b;\n}\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('QASIDA_MAIN');
  });

  it('Pluto rejects tab indentation', () => {
    const result = router.adapter('pluto').validate('result = Add(1, 2)\n\t"bad"\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('PLUTO_TAB');
  });

  it('Vale requires an exported main', () => {
    const result = router.adapter('vale').validate('func main() {\n  println("hi");\n}\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('VALE_MAIN');
  });

  it('Hylo requires public fun main', () => {
    const result = router.adapter('hylo').validate('fun main() {\n  print("hi")\n}\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('HYLO_MAIN');
  });

  it('Jai requires main :: ()', () => {
    const result = router.adapter('jai').validate('#import "Basic"\n\nfn main() {}\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('JAI_MAIN');
  });

  it('Hare rejects a non-void main', () => {
    const result = router.adapter('hare').validate('export fn main() int = {\n\treturn 0;\n};\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('HARE_MAIN_RETURN');
  });

  it('Zen C requires the std/io import for println', () => {
    const result = router.adapter('zen-c').validate('fn main() {\n  println("hi");\n}\n');
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain('ZENC_MISSING_IO_IMPORT');
  });

  it('Hoon rejects keyword statements and missing runes', () => {
    const result = router.adapter('hoon').validate('let x = 1;\n');
    expect(result.ok).toBe(false);
    const codes = result.diagnostics.map((item) => item.code);
    expect(codes).toContain('HOON_RUNE');
    expect(codes).toContain('HOON_KEYWORD');
  });

  it('Ion rejects classes and a missing main entry point', () => {
    const result = router.adapter('ion').validate('class Foo {\n}\n');
    expect(result.ok).toBe(false);
    const codes = result.diagnostics.map((item) => item.code);
    expect(codes).toContain('ION_CLASS');
    expect(codes).toContain('ION_MAIN');
  });
});

describe('config schema', () => {
  const base = `
version: 1
defaults:
  timeoutMs: 1000
languages:
  - id: sample
    name: "Sample"
    family: compiled
    status: experimental
    extensions: [".sample"]
    shebangs: []
    markers: []
    entrypoint: "main.sample"
    toolchain:
      binaries: ["sample"]
      install: "https://example.invalid/sample"
    commands: {}
    optional: []
    docker:
      image: ""
      network: false
      setup: []
    fallback:
      order: [local]
      notes: "Validator only."
    docs:
      - "https://example.invalid/docs"
    limits: []
`;

  it('allows a validator-only language without a Docker image', () => {
    const parsed = parseLanguagesConfig(base);
    expect(parsed.languages[0].docker.image).toBe('');
    expect(parsed.languages[0].fallback.order).toEqual(['local']);
  });

  it('rejects a docker fallback without an image', () => {
    const invalid = base.replace('order: [local]', 'order: [local, docker]');
    expect(() => parseLanguagesConfig(invalid)).toThrow(LanguageConfigError);
  });
});

describe('docker argv', () => {
  it('mounts the workdir, denies network and never uses a shell', () => {
    const argv = dockerRunArgv({
      image: 'python:3.12-slim',
      setup: [],
      network: false,
      cwd: '/tmp/job',
      argv: ['python3', 'main.py'],
    });
    expect(argv.slice(0, 2)).toEqual(['docker', 'run']);
    expect(argv).toContain('none');
    expect(argv).toContain('type=bind,src=/tmp/job,dst=/work');
    expect(argv).toContain('/work');
    expect(argv.join(' ')).toContain('exec python3 main.py');
  });

  it('shell-quotes docker setup arguments', () => {
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });
});

describe('pipeline', () => {
  it('plans documented commands without touching a toolchain', async () => {
    const report = await runPipeline(
      { language: 'gleam', stages: ['build', 'run'] },
      { config, mode: 'plan' },
    );
    expect(report.ok).toBe(true);
    const build = report.stages.find((stage) => stage.stage === 'build');
    expect(build?.status).toBe('skipped');
    expect(build?.argv).toEqual(['gleam', 'build']);
  });

  it('reports validator-only languages as unsupported, not failed', async () => {
    const report = await runPipeline(
      { language: 'glp', stages: ['run'] },
      { config, mode: 'plan' },
    );
    expect(report.ok).toBe(true);
    const run = report.stages.find((stage) => stage.stage === 'run');
    expect(run?.status).toBe('unsupported');
    expect(run?.diagnostics.map((item) => item.code)).toContain('NO_COMMAND');
  });

  it('expands placeholders and executes generated samples locally', async () => {
    const { dir, bins } = await fakeBins(['gleam']);
    try {
      const executor = new RecordingExecutor(bins);
      const report = await runPipeline(
        { language: 'gleam', stages: ['build', 'run'] },
        { config, mode: 'local', executor, keepWorkdir: true },
      );
      expect(report.ok).toBe(true);
      expect(report.stages.filter((stage) => stage.status === 'passed').length).toBe(3);
      for (const call of executor.calls) {
        expect(call.join(' ')).not.toContain('{');
        expect(call[0]).toBe(bins.gleam);
      }
      const buildArgv = report.stages.find((stage) => stage.stage === 'build')?.argv ?? [];
      expect(buildArgv[0]).toBe(bins.gleam);
      if (report.workdir) {
        await expect(readFile(join(report.workdir, 'src/main.gleam'), 'utf8')).resolves.toContain(
          'pub fn main',
        );
        await expect(readFile(join(report.workdir, 'gleam.toml'), 'utf8')).resolves.toContain(
          'gleam_stdlib',
        );
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('scaffolds the documented MoonBit cmd/main layout', async () => {
    const { dir, bins } = await fakeBins(['moon']);
    try {
      const executor = new RecordingExecutor(bins);
      const report = await runPipeline(
        { language: 'moonbit', stages: ['build'] },
        { config, mode: 'local', executor, keepWorkdir: true },
      );
      expect(report.ok).toBe(true);
      expect(report.stages.find((stage) => stage.stage === 'build')?.status).toBe('passed');
      if (report.workdir) {
        await expect(readFile(join(report.workdir, 'moon.mod'), 'utf8')).resolves.toContain(
          'badboy/generated',
        );
        await expect(
          readFile(join(report.workdir, 'cmd/main/moon.pkg'), 'utf8'),
        ).resolves.toContain('pkgtype(kind: "executable")');
        await expect(
          readFile(join(report.workdir, 'cmd/main/main.mbt'), 'utf8'),
        ).resolves.toContain('fn main');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never executes a fake command when the toolchain is missing', async () => {
    const executor = new RecordingExecutor({});
    const report = await runPipeline(
      { language: 'gleam', stages: ['build'] },
      { config, mode: 'local', executor },
    );
    expect(executor.calls).toEqual([]);
    expect(report.ok).toBe(true);
    const build = report.stages.find((stage) => stage.stage === 'build');
    expect(build?.status).toBe('unsupported');
    expect(build?.diagnostics.map((item) => item.code)).toContain('TOOLCHAIN_UNAVAILABLE');
  });

  it('transpiles Quasar before running the Python fallback', async () => {
    const { dir, bins } = await fakeBins(['python3']);
    try {
      const executor = new RecordingExecutor(bins);
      const report = await runPipeline(
        { language: 'quasar', stages: ['run'] },
        { config, mode: 'local', executor, keepWorkdir: true },
      );
      expect(report.ok).toBe(true);
      expect(report.transpiled?.language).toBe('python');
      expect(report.transpiled?.code).toContain('def ');
      const run = report.stages.find((stage) => stage.stage === 'run');
      expect(run?.status).toBe('passed');
      expect(run?.argv?.[0]).toBe(bins.python3);
      if (report.workdir) {
        await expect(readFile(join(report.workdir, 'main.py'), 'utf8')).resolves.toContain('def ');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails validation before any stage runs', async () => {
    const executor = new RecordingExecutor({});
    const report = await runPipeline(
      { language: 'gleam', source: 'fn main() {}\n', stages: ['build'] },
      { config, mode: 'local', executor },
    );
    expect(report.ok).toBe(false);
    expect(executor.calls).toEqual([]);
    expect(report.stages).toHaveLength(1);
    expect(report.stages[0].stage).toBe('validate');
  });
});
