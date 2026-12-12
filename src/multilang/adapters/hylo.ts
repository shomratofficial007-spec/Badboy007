import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class HyloAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['public fun main() {', '  print("Hello, World!")', '}', ''].join('\n');
    }
    return [
      'fun add(_ a: Int, _ b: Int) -> Int {',
      '  a + b',
      '}',
      '',
      'public fun main() {',
      '  print(add(2, 3))',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Hylo',
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      require: [
        {
          pattern: /\bpublic\s+fun\s+main\s*\(/,
          code: 'HYLO_MAIN',
          message: 'No `public fun main()` entry point found',
          hint: 'Every Hylo program defines `public fun main()`.',
        },
      ],
      forbid: [
        {
          pattern: /\bfn\s+\w+\s*\(/,
          code: 'HYLO_FN_KEYWORD',
          message: 'Hylo functions use `fun`, not `fn`',
        },
        {
          pattern: /\breturn\s*;/,
          code: 'HYLO_EMPTY_RETURN',
          message: 'Use `return` only when the function has a result type',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        if (/\bpublic\s+fun\s+main\s*\([^)]+\)/.test(masked)) {
          diagnostics.push(
            makeDiagnostic('error', 'HYLO_MAIN_PARAMS', 'Hylo main takes no parameters'),
          );
        }
        if (/\bvar\s+\w+/.test(masked) && !/&\w+/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'info',
              'HYLO_MUTATION_MARKER',
              'Hylo mutations are marked with `&` at the mutation site',
            ),
          );
        }
        return diagnostics;
      },
    };
  }
}
