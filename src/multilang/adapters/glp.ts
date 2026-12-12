import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class GlpAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return ['hello(world).', ''].join('\n');
    return ['add(X, Y, Z) :- Z =?= X + Y.', '', '?- add(2, 3, Z).', ''].join('\n');
  }

  protected rules() {
    return {
      label: 'GLP',
      lineComments: ['%'],
      singleQuotes: true,
      require: [
        {
          pattern: /\.\s*(?:\r?\n|$)/,
          code: 'GLP_CLAUSE_TERMINATOR',
          message: 'GLP clauses must end with a period',
        },
      ],
      forbid: [
        {
          pattern: /\b(?:function|def|fn|class)\b/,
          code: 'GLP_NON_LOGIC_KEYWORD',
          message: 'GLP is a logic language; use facts and `:-` clauses',
        },
      ],
      extra: (source: string, masked: string) => {
        const diagnostics = [];
        const lines = masked.split(/\r?\n/);
        for (const [index, line] of lines.entries()) {
          const text = line.trim();
          if (!text || text.startsWith('%')) continue;
          if (text.startsWith('?-') && !text.endsWith('.')) {
            diagnostics.push(
              makeDiagnostic('error', 'GLP_QUERY_TERMINATOR', 'Query is missing its trailing period', {
                line: index + 1,
              }),
            );
          }
          if (text.includes(':-') && /:-\s*$/.test(text)) {
            diagnostics.push(
              makeDiagnostic('error', 'GLP_EMPTY_BODY', 'Clause has `:-` but no body', {
                line: index + 1,
              }),
            );
          }
        }
        return diagnostics;
      },
    };
  }
}
