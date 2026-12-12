import type { SampleKind } from '../types.ts';
import { makeDiagnostic } from './helpers.ts';
import { StructuredAdapter } from './structured.ts';

const RUNES = /(?:~\$|~&|\|=|\^\||\^[?=+-]|=\/|=\||::|\$%|%[-+*])/;

export class HoonAdapter extends StructuredAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['~&  "Hello, World!"', '~', ''].join('\n');
    }
    return [
      '=/  add  |=  [a=@ b=@]',
      '  (add a b)',
      '~&  (add 2 3)',
      '~',
      '',
    ].join('\n');
  }

  protected rules() {
    return {
      label: 'Hoon',
      lineComments: ['::'],
      singleQuotes: true,
      require: [
        {
          pattern: RUNES,
          code: 'HOON_RUNE',
          message: 'No Hoon runes found',
          hint: 'Hoon has no keywords; programs are built from runes such as ~&, |=, =/ and ^-.',
        },
      ],
      forbid: [
        {
          pattern: /\b(?:function|def|fn|class|let|return)\b/,
          code: 'HOON_KEYWORD',
          message: 'Hoon has no keyword statements; use runes instead',
        },
      ],
      extra: (source: string, masked: string) => {
        const diagnostics = [];
        if (/~&\s+/.test(masked) && !/(?:^|\n)~(?:\s|$)/m.test(source)) {
          diagnostics.push(
            makeDiagnostic(
              'warning',
              'HOON_TERMINATOR',
              'A ~& print expression is usually terminated by a ~ arm',
            ),
          );
        }
        if (/^\s*\(/m.test(masked) && !/=\/|\|=/.test(masked)) {
          diagnostics.push(
            makeDiagnostic(
              'info',
              'HOON_GATE',
              'A bare parenthesized expression is a formula; executable files usually define a gate with |=',
            ),
          );
        }
        return diagnostics;
      },
    };
  }
}
