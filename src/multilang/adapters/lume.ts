import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, indentDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

export interface ResolvedEnglish {
  intent: string;
  text: string;
  line: number;
}

const KNOWN_ENGLISH: Array<{ intent: string; pattern: RegExp }> = [
  { intent: 'show', pattern: /^show\s+(.+)$/i },
  { intent: 'assign', pattern: /^(?:let|set)\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:be|to)\s+(.+)$/i },
  { intent: 'add', pattern: /^add\s+(.+?)\s+and\s+(.+?)\s*,?\s*call\s+it\s+([A-Za-z_][A-Za-z0-9_]*)$/i },
  { intent: 'if', pattern: /^if\s+(.+)$/i },
  { intent: 'repeat', pattern: /^repeat\s+(\d+)\s+times?$/i },
];

const NORMAL_STARTERS = new Set([
  'let',
  'show',
  'to',
  'return',
  'if',
  'else',
  'for',
  'while',
  'verify',
  'ask',
  'think',
  'generate',
  'import',
  'use',
  'repeat',
  'break',
  'continue',
  'deploy',
  'mode:',
]);

export function resolveEnglish(source: string): {
  statements: ResolvedEnglish[];
  unresolved: Array<{ line: number; text: string }>;
  confidence: number;
} {
  const statements: ResolvedEnglish[] = [];
  const unresolved: Array<{ line: number; text: string }> = [];
  let codeLines = 0;

  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const text = raw.trim();
    if (!text || text.startsWith('#') || /^mode\s*:\s*english$/i.test(text)) continue;
    codeLines += 1;
    const match = KNOWN_ENGLISH.find((entry) => entry.pattern.test(text));
    if (match) {
      statements.push({ intent: match.intent, text, line: index + 1 });
    } else {
      unresolved.push({ line: index + 1, text });
    }
  }

  return {
    statements,
    unresolved,
    confidence: codeLines === 0 ? 0 : statements.length / codeLines,
  };
}

function isEnglishMode(source: string): boolean {
  return /^\s*mode\s*:\s*english\s*$/im.test(source);
}

export class LumeAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return 'show "Hello, World!"\n';
    return ['to add(a, b):', '    return a + b', '', 'show add(2, 3)', ''].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['#'],
      singleQuotes: true,
      tripleQuotes: true,
    });
    diagnostics.push(...maskProblems, ...indentDiagnostics(source));
    diagnostics.push(...balanceDiagnostics(masked, source, { label: 'LUME' }));

    const english = isEnglishMode(source);
    const allowed = new Set(this.config.validation?.allowedIntents ?? []);
    const threshold = this.config.validation?.ambiguousConfidenceThreshold ?? 0.7;

    if (english) {
      const resolved = resolveEnglish(source);
      if (resolved.statements.length === 0) {
        diagnostics.push(
          makeDiagnostic('error', 'LUME_ENGLISH_EMPTY', 'English mode contains no recognised statements'),
        );
      }
      for (const unresolved of resolved.unresolved) {
        diagnostics.push(
          makeDiagnostic(
            'error',
            'LUME_ENGLISH_UNRESOLVED',
            `Cannot deterministically resolve: "${unresolved.text}"`,
            {
              line: unresolved.line,
              hint: 'Use a supported pattern (show …, let x be …, add … and …, if …, repeat N times) or disable English mode.',
            },
          ),
        );
      }
      for (const statement of resolved.statements) {
        if (allowed.size > 0 && !allowed.has(statement.intent)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              'LUME_INTENT_NOT_ALLOWED',
              `Intent "${statement.intent}" is not enabled for this adapter`,
              { line: statement.line },
            ),
          );
        }
      }
      if (resolved.statements.length > 0 && resolved.confidence < threshold) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            'LUME_LOW_CONFIDENCE',
            `English intent confidence ${resolved.confidence.toFixed(2)} is below ${threshold}`,
          ),
        );
      }
      return diagnostics;
    }

    const lines = masked.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const first = trimmed.split(/\s+/)[0];
      if (NORMAL_STARTERS.has(first) || first.startsWith('#')) continue;
      if (/^\s/.test(line)) continue; // continuation/indented block
      if (/^(?:\}|\)|\]|,)/.test(trimmed)) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(trimmed)) {
        diagnostics.push(
          makeDiagnostic('error', 'LUME_UNKNOWN_STATEMENT', `Unknown LUME statement: "${trimmed}"`, {
            line: index + 1,
            hint: 'Start with show/let/to/if/for/while/verify or use `mode: english`.',
          }),
        );
      }
    }

    for (const [index, line] of source.split(/\r?\n/).entries()) {
      if (/^\s*to\s+[A-Za-z_][A-Za-z0-9_]*\([^)]*\)\s*$/.test(line)) {
        diagnostics.push(
          makeDiagnostic('error', 'LUME_FUNCTION_COLON', 'Function declaration is missing its trailing colon', {
            line: index + 1,
          }),
        );
      }
    }
    return diagnostics;
  }

  protected override meta(source: string): Record<string, unknown> {
    if (!isEnglishMode(source)) {
      return { mode: 'lume', statements: source.split(/\r?\n/).filter((line) => line.trim()).length };
    }
    const resolved = resolveEnglish(source);
    return {
      mode: 'english',
      intents: resolved.statements.map((statement) => statement.intent),
      confidence: Number(resolved.confidence.toFixed(2)),
      unresolved: resolved.unresolved.length,
    };
  }
}
