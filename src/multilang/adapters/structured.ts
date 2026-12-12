import type { Diagnostic } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import {
  balanceDiagnostics,
  countMatches,
  indentDiagnostics,
  makeDiagnostic,
  maskSource,
  nonCommentLines,
} from './helpers.ts';

export interface StructuredRule {
  pattern: RegExp;
  code: string;
  message: string;
  hint?: string;
  severity?: Diagnostic['severity'];
}

export interface StructuredRules {
  label: string;
  lineComments?: string[];
  blockComments?: string[][];
  singleQuotes?: boolean;
  backtickStrings?: boolean;
  tripleQuotes?: boolean;
  lineCommentBoundary?: boolean;
  pairs?: Array<[string, string]>;
  balance?: boolean;
  indent?: boolean;
  require?: StructuredRule[];
  forbid?: StructuredRule[];
  extra?: (source: string, masked: string) => Diagnostic[];
}

/**
 * Shared structural validator for languages whose only honest check (without
 * a local compiler) is lexical: comments/strings are masked, delimiters are
 * balanced, required entry points are present, and banned constructs are
 * rejected. It never claims a program compiles.
 */
export abstract class StructuredAdapter extends ConfigAdapter {
  protected abstract rules(): StructuredRules;

  protected validateLanguage(source: string): Diagnostic[] {
    const rules = this.rules();
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: rules.lineComments,
      blockComments: (rules.blockComments ?? []).filter(
        (pair): pair is [string, string] => pair.length >= 2,
      ),
      singleQuotes: rules.singleQuotes,
      backtickStrings: rules.backtickStrings,
      tripleQuotes: rules.tripleQuotes,
      lineCommentBoundary: rules.lineCommentBoundary,
    });
    diagnostics.push(...maskProblems);

    if (rules.balance !== false) {
      diagnostics.push(
        ...balanceDiagnostics(masked, source, {
          label: rules.label,
          ...(rules.pairs ? { pairs: rules.pairs } : {}),
        }),
      );
    }
    if (rules.indent) diagnostics.push(...indentDiagnostics(source));

    for (const rule of rules.require ?? []) {
      if (!rule.pattern.test(masked)) {
        diagnostics.push(
          makeDiagnostic(rule.severity ?? 'error', rule.code, rule.message, {
            hint: rule.hint,
          }),
        );
      }
    }

    for (const rule of rules.forbid ?? []) {
      if (!rule.pattern.test(masked)) continue;
      diagnostics.push(
        makeDiagnostic(rule.severity ?? 'error', rule.code, rule.message, {
          hint: rule.hint,
        }),
      );
    }

    for (const keyword of this.config.validation?.bannedKeywords ?? []) {
      if (!keyword) continue;
      const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escaped, 'g');
      for (const match of masked.matchAll(pattern)) {
        const offset = match.index ?? 0;
        diagnostics.push(
          makeDiagnostic(
            'error',
            `${this.config.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_BANNED_KEYWORD`,
            `"${keyword.trim()}" is not valid ${this.config.name} syntax`,
            { line: masked.slice(0, offset).split('\n').length },
          ),
        );
      }
    }

    if (rules.extra) diagnostics.push(...rules.extra(source, masked));
    return diagnostics;
  }

  protected override meta(source: string): Record<string, unknown> {
    return {
      lines: Math.max(1, nonCommentLines(source)),
      functions: countMatches(source, /\b(?:fn|fun|func|function|def|def-fns)\b/g),
    };
  }
}
