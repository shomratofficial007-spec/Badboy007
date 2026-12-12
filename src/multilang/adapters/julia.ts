import type { AdapterContext, Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, indentDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

const PROJECT_TOML = `name = "MultilangJulia"
uuid = "6c2f0f9e-2f4d-4f4e-9f7a-1b5c6d7e8f90"
version = "0.1.0"
`;

const BLOCK_OPENERS =
  /^\s*(?:function|if|for|while|begin|let|module|baremodule|struct|macro|try|quote)\b/;

export class JuliaAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return 'println("Hello, World!")\n';
    return [
      'function add(a, b)',
      '    return a + b',
      'end',
      '',
      'println(add(2, 3))',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['#'],
      blockComments: [['#=', '=#']],
      singleQuotes: true,
      tripleQuotes: true,
    });
    diagnostics.push(
      ...maskProblems,
      ...balanceDiagnostics(masked, source, { label: 'Julia' }),
      ...indentDiagnostics(source),
    );

    let openers = 0;
    let ends = 0;
    let bracketDepth = 0;
    for (const line of masked.split(/\r?\n/)) {
      for (const character of line) {
        if (character === '[' || character === '(' || character === '{') bracketDepth += 1;
        if (character === ']' || character === ')' || character === '}') bracketDepth = Math.max(0, bracketDepth - 1);
      }
      if (BLOCK_OPENERS.test(line)) openers += 1;
      if (/\bdo\s*$/.test(line)) openers += 1;
      if (bracketDepth === 0 && /^\s*end\b/.test(line)) ends += 1;
    }

    if (ends > openers) {
      diagnostics.push(
        makeDiagnostic('error', 'JULIA_EXTRA_END', `Found ${ends} end statements but only ${openers} block openers`),
      );
    } else if (openers > ends) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'JULIA_MISSING_END',
          `Found ${openers} block openers but only ${ends} end statements`,
          { hint: 'Every function/if/for/while/struct block needs a matching end.' },
        ),
      );
    }

    const returnAtTop = /^\s*return\b/m.test(masked);
    if (returnAtTop && openers === 0) {
      diagnostics.push(
        makeDiagnostic('warning', 'JULIA_TOP_LEVEL_RETURN', 'return at top level is only valid inside a function'),
      );
    }
    return diagnostics;
  }

  async projectFiles(context: AdapterContext): Promise<Record<string, string>> {
    if (await context.fileExists('Project.toml')) return {};
    return { 'Project.toml': PROJECT_TOML };
  }
}
