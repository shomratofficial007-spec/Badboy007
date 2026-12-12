import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class ValeAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['import stdlib.*;', '', 'exported func main() {', '  println("Hello, World!");', '}', ''].join(
        '\n',
      );
    }
    return [
      'import stdlib.*;',
      '',
      'func add(a int, b int) int {',
      '  a + b',
      '}',
      '',
      'exported func main() {',
      '  println(add(2, 3));',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Vale',
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      require: [
        {
          pattern: /\bexported\s+func\s+main\s*\(/,
          code: 'VALE_MAIN',
          message: 'No `exported func main()` entry point found',
          hint: 'Vale entry points are marked `exported`.',
        },
      ],
      forbid: [
        {
          pattern: /\b(?:class|interface|extends|implements)\b/,
          code: 'VALE_CLASS',
          message: 'Vale is not a class-based language; use structs and interfaces',
        },
        {
          pattern: /\bfn\s+\w+\s*\(/,
          code: 'VALE_FN_KEYWORD',
          message: 'Vale functions use `func`, not `fn`',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        if (/\bexported\s+func\s+main\s*\([^)]*\)\s*(?!\{)[^{\n]*\S/.test(masked)) {
          diagnostics.push(
            makeDiagnostic('warning', 'VALE_MAIN_RETURN', 'Vale main conventionally returns nothing'),
          );
        }
        if (/\b(?:gc|garbage[_-]?collect|new\s+\w+\s*\()/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'VALE_GC',
              'Vale uses generational references, not a garbage collector; verify this API exists',
            ),
          );
        }
        return diagnostics;
      },
    };
  }
}
