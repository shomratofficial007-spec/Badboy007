import type { AdapterContext, SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

const PROJECT_FILE = [
  'name = "main"',
  'version = "0.1.0"',
  'target = "erlang"',
  '',
  '[dependencies]',
  'gleam_stdlib = ">= 0.44.0 and < 2.0.0"',
  '',
].join('\n');

export class GleamAdapter extends StructuredAdapter {
  filename(_kind: SampleKind): string {
    return 'src/main.gleam';
  }

  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['import gleam/io', '', 'pub fn main() {', '  io.println("Hello, World!")', '}', ''].join(
        '\n',
      );
    }
    return [
      'import gleam/io',
      '',
      'fn add(a: Int, b: Int) -> Int {',
      '  a + b',
      '}',
      '',
      'pub fn main() {',
      '  io.println(add(2, 3))',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Gleam',
      lineComments: ['//'],
      singleQuotes: true,
      require: [
        {
          pattern: /\bpub\s+fn\s+main\s*\(/,
          code: 'GLEAM_MAIN',
          message: 'No public `pub fn main()` entry point found',
          hint: 'Gleam entry points are `pub fn main() { ... }`.',
        },
      ],
      forbid: [
        {
          pattern: /\bconsole\.log\s*\(/,
          code: 'GLEAM_CONSOLE',
          message: 'Gleam does not provide console.log; use `gleam/io.println`',
        },
        {
          pattern: /\b(?:let\s+mut|var)\b/,
          code: 'GLEAM_MUTABILITY',
          message: 'Gleam bindings are immutable; use recursion or the standard library',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        if (/\bio\.println\s*\(/.test(masked) && !/\bimport\s+gleam\/io\b/.test(masked)) {
          diagnostics.push(
            makeDiagnostic('error', 'GLEAM_MISSING_IO_IMPORT', 'io.println is used without `import gleam/io`'),
          );
        }
        return diagnostics;
      },
    };
  }

  async projectFiles(context: AdapterContext): Promise<Record<string, string>> {
    if (await context.fileExists('gleam.toml')) return {};
    return { 'gleam.toml': PROJECT_FILE };
  }
}
