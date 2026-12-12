import type { AdapterContext, SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

const ADD_TEMPLATE = ['result = Add(a, b)', '    result = a + b', ''].join('\n');

export class PlutoAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return '"Hello, World!"\n';
    return ['result = Add(2, 3)', '"Result:"', 'result', ''].join('\n');
  }

  protected rules() {
    return {
      label: 'Pluto',
      lineComments: ['#'],
      singleQuotes: false,
      indent: true,
      require: [],
      forbid: [
        {
          pattern: /\b(?:fn|fun|def|function)\s+\w+/,
          code: 'PLUTO_FUNCTION_KEYWORD',
          message: 'Pluto templates are declared as `output = Name(inputs)`, not with fn/def',
        },
        {
          pattern: /\t/,
          code: 'PLUTO_TAB',
          message: 'Pluto indentation must use spaces, never tabs',
        },
      ],
      extra: (source: string, masked: string) => {
        const diagnostics = [];
        if (/,\s*$/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'PLUTO_CONTINUATION',
              'Pluto continues a line when the next line is indented further; a trailing comma is not the rule',
            ),
          );
        }
        if (/^\s*["'][^"']*["']\s*$/m.test(source) && !/"-/.test(source) && !/,/.test(source)) {
          diagnostics.push(
            makeDiagnostic('info', 'PLUTO_IMPLICIT_PRINT', 'A bare string on a line is printed by Pluto'),
          );
        }
        return diagnostics;
      },
    };
  }

  async projectFiles(context: AdapterContext): Promise<Record<string, string>> {
    if (/\bAdd\s*\(/.test(context.source) && !(await context.fileExists('add.pt'))) {
      return { 'add.pt': ADD_TEMPLATE };
    }
    return {};
  }
}
