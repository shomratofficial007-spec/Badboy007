import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import {
  approximateTokens,
  balanceDiagnostics,
  indentDiagnostics,
  makeDiagnostic,
  maskSource,
  nonCommentLines,
} from './helpers.ts';

export class SynoemaAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return 'main = show "Hello, World!"\n';
    return ['add a b = a + b', 'main = show (add 2 3)', ''].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['--'],
      singleQuotes: false,
    });
    diagnostics.push(
      ...maskProblems,
      ...balanceDiagnostics(masked, source, { label: 'Synoema' }),
      ...indentDiagnostics(source),
    );

    const pattern = this.config.validation?.entrypointPattern;
    if (pattern) {
      let matches = false;
      try {
        matches = new RegExp(pattern, 'm').test(masked);
      } catch {
        diagnostics.push(
          makeDiagnostic('error', 'SYNOEMA_BAD_PATTERN', `Invalid entrypointPattern in languages.yaml: ${pattern}`),
        );
        return diagnostics;
      }
      if (!matches) {
        diagnostics.push(
          makeDiagnostic('error', 'SYNOEMA_ENTRYPOINT', 'No `main = ...` entry point found', {
            hint: 'Synoema programs start with `main = <expr>`.',
          }),
        );
      }
    }

    for (const keyword of this.config.validation?.bannedKeywords ?? []) {
      let offset = masked.indexOf(keyword);
      while (offset !== -1) {
        const line = masked.slice(0, offset).split('\n').length;
        diagnostics.push(
          makeDiagnostic(
            'error',
            'SYNOEMA_BANNED_KEYWORD',
            `"${keyword.trim()}" is not Synoema syntax; use pattern matching, the ? -> : conditional or show instead`,
            { line },
          ),
        );
        offset = masked.indexOf(keyword, offset + keyword.length);
      }
    }

    if (/\[[^\]\n]*,/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'SYNOEMA_LIST_COMMAS', 'Synoema lists are space-separated; commas are ignored', {
          hint: 'Write [1 2 3] instead of [1, 2, 3].',
        }),
      );
    }
    return diagnostics;
  }

  protected override meta(source: string): Record<string, unknown> {
    const lines = Math.max(1, nonCommentLines(source));
    const tokens = approximateTokens(source);
    return { tokens, codeLines: lines, tokensPerLine: Number((tokens / lines).toFixed(2)) };
  }

  validate(source: string) {
    const result = super.validate(source);
    const ratio = this.config.validation?.tokenBudgetRatio;
    if (ratio && typeof result.meta?.tokensPerLine === 'number' && result.meta.tokensPerLine > ratio) {
      result.diagnostics.push(
        makeDiagnostic(
          'warning',
          'SYNOEMA_TOKEN_BUDGET',
          `${result.meta.tokensPerLine} tokens/line exceeds the ${ratio} budget`,
          { hint: 'Prefer pipes and pattern matching to verbose helper bindings.' },
        ),
      );
    }
    return result;
  }
}
