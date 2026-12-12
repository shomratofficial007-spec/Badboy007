import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class JaiAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['#import "Basic"', '', 'main :: () {', '    print("Hello, World!\\n");', '}', ''].join(
        '\n',
      );
    }
    return [
      '#import "Basic"',
      '',
      'add :: (a: int, b: int) -> int {',
      '    return a + b;',
      '}',
      '',
      'main :: () {',
      '    print("%d\\n", add(2, 3));',
      '}',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Jai',
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      require: [
        {
          pattern: /\bmain\s*::\s*\(/,
          code: 'JAI_MAIN',
          message: 'No `main :: ()` entry point found',
          hint: 'Jai declarations use `name :: (params) { ... }`.',
        },
      ],
      forbid: [
        {
          pattern: /\b(?:fn|fun|def|function)\s+\w+/,
          code: 'JAI_DECLARATION',
          message: 'Jai declarations use `name ::`, not fn/def/function',
        },
      ],
      extra: (_source: string, masked: string) => {
        const diagnostics = [];
        if (/\bmain\s*::\s*\(/.test(masked) && !/#import\s+"Basic"/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'JAI_BASIC_IMPORT',
              'print and basic types are provided by the Basic module; import it explicitly',
            ),
          );
        }
        if (/;\s*$/.test(masked) === false && /\breturn\s+\w+/.test(masked)) {
          diagnostics.push(
            makeDiagnostic('warning', 'JAI_SEMICOLON', 'Jai statements conventionally end with a semicolon'),
          );
        }
        return diagnostics;
      },
    };
  }
}
