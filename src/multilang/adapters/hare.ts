import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class HareAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['use fmt;', '', 'export fn main() void = {', '\tfmt::println("Hello world!")!;', '};', ''].join(
        '\n',
      );
    }
    return [
      'use fmt;',
      '',
      'fn add(a: int, b: int) int = {',
      '\treturn a + b;',
      '};',
      '',
      'export fn main() void = {',
      '\tfmt::printfln("{}", add(2, 3))!;',
      '};',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Hare',
      lineComments: ['//'],
      singleQuotes: true,
      require: [
        {
          pattern: /\bexport\s+fn\s+main\s*\(/,
          code: 'HARE_MAIN',
          message: 'No `export fn main()` entry point found',
          hint: 'Hare entry points must be exported so the runtime can call them.',
        },
      ],
      forbid: [
        {
          pattern: /\b(?:class|def|function)\s+\w+/,
          code: 'HARE_KEYWORD',
          message: 'Hare uses `fn`, `let`, `const`, `type` and `def` only for constants',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        const mainSignature = masked.match(/\bfn\s+main\s*\([^)]*\)\s*([^\n{=]*)/);
        if (mainSignature && !/^\s*void\b/.test(mainSignature[1])) {
          diagnostics.push(
            makeDiagnostic('error', 'HARE_MAIN_RETURN', 'Hare main must return void'),
          );
        }
        if (/fmt::/.test(masked) && !/\buse\s+fmt\s*;/.test(masked)) {
          diagnostics.push(
            makeDiagnostic('error', 'HARE_MISSING_FMT', 'fmt is used without `use fmt;`'),
          );
        }
        for (const line of masked.split(/\r?\n/)) {
          if (!/fmt::print(?:ln|fln)?\s*\(/.test(line) || line.includes('!')) continue;
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'HARE_ERROR_ASSERTION',
              'Hare I/O calls return an error union; append `!` or handle the error',
            ),
          );
        }
        return diagnostics;
      },
    };
  }
}
