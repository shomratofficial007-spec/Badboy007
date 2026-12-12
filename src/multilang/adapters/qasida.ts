import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class QasidaAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['fn main() -> int {', '    println("Hello, World!");', '    return 0;', '}', ''].join(
        '\n',
      );
    }
    return [
      'fn add(a: int, b: int) -> int {',
      '    return a + b;',
      '}',
      '',
      'fn main() -> int {',
      '    println(add(2, 3));',
      '    return 0;',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Qasida',
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      require: [
        {
          pattern: /\bfn\s+main\s*\(/,
          code: 'QASIDA_MAIN',
          message: 'No `fn main()` entry point found',
          hint: 'Qasida programs use C-like `fn main() -> int { ... }`.',
        },
      ],
      forbid: [
        {
          pattern: /\bconsole\.log\s*\(/,
          code: 'QASIDA_CONSOLE',
          message: 'Use Qasida println instead of console.log',
        },
        {
          pattern: /\b(?:function|def)\s+\w+\s*\(/,
          code: 'QASIDA_FUNCTION_KEYWORD',
          message: 'Qasida functions use `fn`',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        if (/\bfn\s+main\s*\([^)]*\)\s*\{/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'QASIDA_MAIN_RETURN',
              'Documented Qasida main returns int; add `-> int` and `return 0;` unless your compiler accepts void main',
            ),
          );
        }
        for (const [index, line] of masked.split(/\r?\n/).entries()) {
          if (/\blet\s+mut\s+\w+\s*=/.test(line)) {
            diagnostics.push(
              makeDiagnostic(
                'warning',
                'QASIDA_MUTABLE_TYPE',
                'Mutable Qasida bindings are usually annotated (`let mut total: float = 0.0;`)',
                { line: index + 1 },
              ),
            );
          }
        }
        return diagnostics;
      },
    };
  }
}
