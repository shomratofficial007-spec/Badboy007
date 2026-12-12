import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

export class RAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return 'cat("Hello, World!\\n")\n';
    return ['add <- function(a, b) {', '  a + b', '}', '', 'cat(add(2, 3), "\\n")', ''].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['#'],
      singleQuotes: true,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'R' }));

    if (!/<-/.test(masked) && !/\bfunction\s*\(/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'R_NO_ASSIGNMENT', 'No R assignment (`<-`) found', {
          hint: 'Use `name <- value`; `=` works at top level but is not idiomatic.',
        }),
      );
    }
    for (const [index, line] of masked.split(/\r?\n/).entries()) {
      if (/^\s*[A-Za-z_.][A-Za-z0-9_.]*\s*=[^=]/.test(line)) {
        diagnostics.push(
          makeDiagnostic('warning', 'R_EQUALS_ASSIGNMENT', 'Use `<-` instead of `=` for assignment', {
            line: index + 1,
          }),
        );
      }
    }
    if (/\blibrary\s*\(\s*["']?(?!base\b|stats\b|utils\b|methods\b|graphics\b|grDevices\b|datasets\b)[A-Za-z0-9._]+/.test(source)) {
      diagnostics.push(
        makeDiagnostic('info', 'R_EXTERNAL_PACKAGE', 'Program loads a CRAN package; it is not installed automatically'),
      );
    }
    return diagnostics;
  }
}
