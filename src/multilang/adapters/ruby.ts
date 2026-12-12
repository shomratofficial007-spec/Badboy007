import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

const BLOCK_OPENER =
  /^\s*(?:def|class|module|if|unless|case|while|until|for|begin)\b/;
const DO_OPENER = /\bdo(?:\s*\|[^|]*\|)?\s*$/;

export class RubyAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return 'puts "Hello, World!"\n';
    return ['def add(a, b)', '  a + b', 'end', '', 'puts add(2, 3)', ''].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['#'],
      blockComments: [['=begin', '=end']],
      singleQuotes: true,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'Ruby' }));

    let openers = 0;
    let ends = 0;
    for (const line of masked.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^end\b/.test(trimmed)) {
        ends += 1;
      } else if (BLOCK_OPENER.test(line) || DO_OPENER.test(line)) {
        openers += 1;
      }
    }

    if (ends > openers) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'RUBY_EXTRA_END',
          `Found ${ends} "end" keywords but only ${openers} block openers`,
          { hint: 'Check for a stray end or a one-line modifier if/while.' },
        ),
      );
    } else if (openers > ends) {
      diagnostics.push(
        makeDiagnostic(
          'warning',
          'RUBY_MISSING_END',
          `Only ${ends} "end" keywords for ${openers} block openers`,
          { hint: 'The authoritative check is `ruby -c`; this is a heuristic.' },
        ),
      );
    }
    if (/\brequire\s+['"][^'"]+['"]/.test(masked) && !/\b(true|false)\b/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('info', 'RUBY_REQUIRE', 'Program loads external libraries; ensure they are installed'),
      );
    }
    return diagnostics;
  }
}
