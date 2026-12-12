import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

const DANGEROUS: Array<{ pattern: RegExp; code: string; message: string }> = [
  { pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+\/(?:\s|$)/, code: 'BASH_RM_ROOT', message: 'Refusing to delete from the filesystem root' },
  { pattern: /\bsudo\b/, code: 'BASH_SUDO', message: 'sudo is not allowed in generated scripts' },
  { pattern: /\bmkfs(?:\.|\s)/, code: 'BASH_MKFS', message: 'Filesystem formatting is not allowed' },
  { pattern: /\bdd\s+[^\n]*\bof=\/dev\//, code: 'BASH_DD_DEVICE', message: 'Writing raw images to devices is not allowed' },
  { pattern: /:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:\s*&/, code: 'BASH_FORK_BOMB', message: 'Fork bomb detected' },
  { pattern: /\bcurl\b[^\n|]*\|\s*(?:ba)?sh\b/, code: 'BASH_PIPE_TO_SHELL', message: 'Piping remote content into a shell is not allowed' },
  { pattern: /\bwget\b[^\n|]*\|\s*(?:ba)?sh\b/, code: 'BASH_PIPE_TO_SHELL', message: 'Piping remote content into a shell is not allowed' },
];

export class BashAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['#!/usr/bin/env bash', 'set -euo pipefail', '', 'echo "Hello, World!"', ''].join('\n');
    }
    return [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      '',
      'add() {',
      '  printf \'%s\\n\' "$(( $1 + $2 ))"',
      '}',
      '',
      'add 2 3',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['#'],
      singleQuotes: true,
      lineCommentBoundary: true,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'Bash' }));

    for (const rule of DANGEROUS) {
      if (rule.pattern.test(source)) {
        diagnostics.push(makeDiagnostic('error', rule.code, rule.message));
      }
    }
    if (!/\bset\s+-[a-zA-Z]*e/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'BASH_NO_ERREXIT', 'Script does not enable errexit', {
          hint: 'Start with `set -euo pipefail`.',
        }),
      );
    }
    if (/\b(?:nc|netcat)\s+-[a-zA-Z]*l/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'BASH_LISTENER', 'Opening a network listener is usually not intended'),
      );
    }
    if (/\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/.test(masked) && !/"[^"]*\$\{?[A-Za-z_]/.test(source)) {
      diagnostics.push(
        makeDiagnostic('info', 'BASH_QUOTE_VARIABLES', 'Quote variable expansions to avoid word splitting'),
      );
    }
    return diagnostics;
  }
}
