import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class IonAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['main() {', '    println("Hello, World!");', '}', ''].join('\n');
    }
    return [
      'add(a: int, b: int): int {',
      '    return a + b;',
      '}',
      '',
      'main() {',
      '    println("%d", add(2, 3));',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Ion',
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      require: [
        {
          pattern: /\bmain\s*\(/,
          code: 'ION_MAIN',
          message: 'No `main()` entry point found',
          hint: 'Ion is C-like: declare `main() { ... }` with typed parameters.',
        },
      ],
      forbid: [
        {
          pattern: /\bclass\s+\w+/,
          code: 'ION_CLASS',
          message: 'Ion has no classes; use structs and functions',
        },
        {
          pattern: /\b(?:function|def)\s+\w+\s*\(/,
          code: 'ION_FUNCTION_KEYWORD',
          message: 'Ion functions are declared as `name(params): type { ... }`',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        if (/\bprintln\s*\(\s*"[^"%]*"\s*,\s*/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'ION_PRINTF_FORMAT',
              'Multiple println arguments usually need a format string such as "%d"',
            ),
          );
        }
        return diagnostics;
      },
    };
  }
}
