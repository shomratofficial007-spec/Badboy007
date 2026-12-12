import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class ZenCAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['import "std/io.zc"', '', 'fn main() {', '    println("Hello, World!");', '}', ''].join(
        '\n',
      );
    }
    return [
      'import "std/io.zc"',
      '',
      'fn add(a: i32, b: i32) -> i32 {',
      '    return a + b;',
      '}',
      '',
      'fn main() {',
      '    println(format("%d", add(2, 3)));',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Zen C',
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      require: [
        {
          pattern: /\bfn\s+main\s*\(/,
          code: 'ZENC_MAIN',
          message: 'No `fn main()` entry point found',
          hint: 'Zen C programs use C-like `fn main() { ... }`.',
        },
      ],
      forbid: [
        {
          pattern: /\b(?:def|function)\s+\w+\s*\(/,
          code: 'ZENC_FUNCTION_KEYWORD',
          message: 'Zen C functions use `fn`, not def/function',
        },
        {
          pattern: /\bstd::/,
          code: 'ZENC_CPP_NAMESPACE',
          message: 'Zen C is C11-compatible, not C++; do not use C++ namespaces',
        },
      ],
      extra: (source: string, masked: string) => {
        const diagnostics = [];
        if (/\bprintln\s*\(/.test(masked) && !/import\s+"std\/io\.zc"/.test(source)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              'ZENC_MISSING_IO_IMPORT',
              'println is provided by std/io.zc; import it explicitly',
            ),
          );
        }
        if (/\bprintln\s*\([^)]*,[^)]*\)/.test(masked) && !/\bformat\s*\(/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'ZENC_FORMAT',
              'println takes one const char*; use format("...", ...) for formatted output',
            ),
          );
        }
        return diagnostics;
      },
    };
  }
}
