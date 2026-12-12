import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

export class SleightAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return '"Hello, World!"\n';
    return [
      '(def-fns _ $ (many add : (many (Nat) a) (many (Nat) b) -> (many (Nat) c))',
      '  (nat-add a $ notail $ b))',
      '',
      '(add 2 3)',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Sleight',
      lineComments: [';'],
      singleQuotes: false,
      require: [],
      forbid: [
        {
          pattern: /\(defun\b|\(lambda\b|\bdefine\s*\(/,
          code: 'SLEIGHT_SCHEME_FORM',
          message: 'Sleight uses def-fns/def-adts, not Scheme define/defun/lambda',
        },
      ],
      extra: (source: string, masked: string) => {
        const diagnostics = [];
        if (!/\(def-(?:fns|adts)\b/.test(masked) && !/^\s*(?:"[^"]*"|\()/m.test(source)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              'SLEIGHT_FORM',
              'No Sleight definition or final expression found',
              {
                hint: 'A Sleight file is a list of s-expressions, optionally ending in a value to print.',
              },
            ),
          );
        }
        if (/\(def-fns\b/.test(masked) && !/->/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              'SLEIGHT_SIGNATURE',
              'def-fns is missing a `params -> result` signature',
            ),
          );
        }
        if (/\(def-fns\b/.test(masked) && !/\b(?:erased|many|unique)\b/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              'SLEIGHT_MULTIPLICITY',
              'Every Sleight binder must state a multiplicity (erased, many or unique)',
            ),
          );
        }
        if (/\(def-fns\b/.test(masked) && !/\b(?:subterm|notail|tail)\b/.test(masked) && /\brecurs|self\b/.test(source)) {
          diagnostics.push(
            makeDiagnostic('warning', 'SLEIGHT_TERMINATION', 'Recursive calls need a subterm or level proof'),
          );
        }
        return diagnostics;
      },
    };
  }
}
