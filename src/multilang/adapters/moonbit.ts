import type { AdapterContext, SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

const MODULE_FILE = ['name = "badboy/generated"', 'version = "0.1.0"', ''].join('\n');
const PACKAGE_FILE = ['pkgtype(kind: "executable")', ''].join('\n');

export class MoonBitAdapter extends StructuredAdapter {
  filename(_kind: SampleKind): string {
    return 'cmd/main/main.mbt';
  }

  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['fn main {', '  println("Hello, World!")', '}', ''].join('\n');
    }
    return [
      'fn add(a : Int, b : Int) -> Int {',
      '  a + b',
      '}',
      '',
      'fn main {',
      '  println(add(2, 3))',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'MoonBit',
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      require: [
        {
          pattern: /\bfn\s+main\b/,
          code: 'MOONBIT_MAIN',
          message: 'No `fn main` entry point found',
          hint: 'MoonBit programs define `fn main { ... }`.',
        },
      ],
      forbid: [
        {
          pattern: /\bconsole\.log\s*\(/,
          code: 'MOONBIT_CONSOLE',
          message: 'Use MoonBit `println` instead of console.log',
        },
        {
          pattern: /\bfunction\s+\w+\s*\(/,
          code: 'MOONBIT_FUNCTION_KEYWORD',
          message: 'MoonBit functions use `fn`, not `function`',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        if (/\bfn\s+main\s*\(\s*\)/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'MOONBIT_MAIN_PARENS',
              'MoonBit main is written `fn main { ... }` without an empty parameter list',
            ),
          );
        }
        if (/\bfn\s+main\s*\{/.test(masked) && !/\b(?:println|inspect)\s*\(/.test(masked)) {
          diagnostics.push(
            makeDiagnostic('warning', 'MOONBIT_NO_OUTPUT', 'main does not print or inspect a value'),
          );
        }
        return diagnostics;
      },
    };
  }

  async projectFiles(context: AdapterContext): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    if (!(await context.fileExists('moon.mod'))) files['moon.mod'] = MODULE_FILE;
    if (!(await context.fileExists('moon.pkg'))) files['moon.pkg'] = '';
    if (!(await context.fileExists('cmd/main/moon.pkg'))) {
      files['cmd/main/moon.pkg'] = PACKAGE_FILE;
    }
    return files;
  }
}
