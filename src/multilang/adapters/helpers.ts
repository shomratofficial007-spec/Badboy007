import type { Diagnostic } from '../types.ts';

export interface MaskOptions {
  lineComments?: string[];
  blockComments?: Array<[string, string]>;
  singleQuotes?: boolean;
  backtickStrings?: boolean;
  tripleQuotes?: boolean;
  /** For shells: `#` only starts a comment at line start or after whitespace. */
  lineCommentBoundary?: boolean;
}

export interface MaskResult {
  masked: string;
  diagnostics: Diagnostic[];
}

/**
 * Replace comments and string contents with spaces while preserving newlines.
 * The result is only used for structural checks (braces, keywords), never
 * executed. A small state machine keeps offsets stable so diagnostics can point
 * at the original line and column.
 */
export function maskSource(source: string, options: MaskOptions = {}): MaskResult {
  const lineComments = options.lineComments ?? [];
  const blockComments = options.blockComments ?? [];
  const singleQuotes = options.singleQuotes ?? false;
  const backtickStrings = options.backtickStrings ?? false;
  const tripleQuotes = options.tripleQuotes ?? false;
  const characters = source.split('');
  const diagnostics: Diagnostic[] = [];
  let index = 0;

  const blank = (from: number, to: number): void => {
    for (let position = from; position < to; position += 1) {
      if (characters[position] !== '\n' && characters[position] !== '\r') {
        characters[position] = ' ';
      }
    }
  };

  while (index < source.length) {
    const blockComment = blockComments.find(([start]) => source.startsWith(start, index));
    if (blockComment) {
      const close = source.indexOf(blockComment[1], index + blockComment[0].length);
      if (close === -1) {
        diagnostics.push({
          severity: 'error',
          code: 'UNTERMINATED_COMMENT',
          message: `Unterminated block comment starting with ${blockComment[0]}`,
          line: lineOf(source, index),
          column: columnOf(source, index),
        });
        blank(index, source.length);
        index = source.length;
        continue;
      }
      const stop = close + blockComment[1].length;
      blank(index, stop);
      index = stop;
      continue;
    }

    const lineComment = lineComments.find(
      (token) =>
        source.startsWith(token, index) &&
        (!options.lineCommentBoundary ||
          token !== '#' ||
          index === 0 ||
          source[index - 1] === '\n' ||
          /\s/.test(source[index - 1])),
    );
    if (lineComment) {
      const end = source.indexOf('\n', index);
      const stop = end === -1 ? source.length : end;
      blank(index, stop);
      index = stop;
      continue;
    }

    const triple = tripleQuotes ? source.startsWith('"""', index) || source.startsWith("'''", index) : false;
    if (triple) {
      const marker = source.slice(index, index + 3);
      const close = source.indexOf(marker, index + 3);
      if (close === -1) {
        diagnostics.push({
          severity: 'error',
          code: 'UNTERMINATED_STRING',
          message: 'Unterminated triple-quoted string',
          line: lineOf(source, index),
          column: columnOf(source, index),
        });
        blank(index, source.length);
        index = source.length;
        continue;
      }
      blank(index, close + 3);
      index = close + 3;
      continue;
    }

    const character = source[index];
    const isString =
      character === '"' ||
      (singleQuotes && character === "'") ||
      (backtickStrings && character === '`');
    if (isString) {
      const quote = character;
      let cursor = index + 1;
      let closed = false;
      while (cursor < source.length) {
        const current = source[cursor];
        if (current === '\\') {
          cursor += 2;
          continue;
        }
        if (current === quote) {
          cursor += 1;
          closed = true;
          break;
        }
        cursor += 1;
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          code: 'UNTERMINATED_STRING',
          message: `Unterminated ${quote}-quoted string`,
          line: lineOf(source, index),
          column: columnOf(source, index),
        });
        blank(index, source.length);
        index = source.length;
        continue;
      }
      blank(index, cursor);
      index = cursor;
      continue;
    }

    index += 1;
  }

  return { masked: characters.join(''), diagnostics };
}

export function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < source.length; index += 1) {
    if (source[index] === '\n') line += 1;
  }
  return line;
}

export function columnOf(source: string, offset: number): number {
  const start = source.lastIndexOf('\n', Math.max(0, offset - 1));
  return offset - start;
}

export interface BalanceOptions {
  pairs?: Array<[string, string]>;
  label?: string;
  severity?: 'error' | 'warning';
}

export function balanceDiagnostics(
  masked: string,
  source: string,
  options: BalanceOptions = {},
): Diagnostic[] {
  const pairs = options.pairs ?? [
    ['{', '}'],
    ['(', ')'],
    ['[', ']'],
  ];
  const openers = new Map(pairs.map(([open, close]) => [open, close]));
  const closers = new Map(pairs.map(([open, close]) => [close, open]));
  const stack: Array<{ character: string; offset: number }> = [];
  const diagnostics: Diagnostic[] = [];
  const severity = options.severity ?? 'error';

  for (let index = 0; index < masked.length; index += 1) {
    const character = masked[index];
    if (openers.has(character)) {
      stack.push({ character, offset: index });
      continue;
    }
    const expected = closers.get(character);
    if (!expected) continue;
    const top = stack.pop();
    if (!top) {
      diagnostics.push({
        severity,
        code: 'UNEXPECTED_CLOSING_DELIMITER',
        message: `Unexpected "${character}"${options.label ? ` in ${options.label}` : ''}`,
        line: lineOf(source, index),
        column: columnOf(source, index),
      });
      continue;
    }
    if (top.character !== expected) {
      diagnostics.push({
        severity,
        code: 'MISMATCHED_DELIMITER',
        message: `Expected "${openers.get(top.character)}" before "${character}"${options.label ? ` in ${options.label}` : ''}`,
        line: lineOf(source, index),
        column: columnOf(source, index),
      });
    }
  }

  for (const entry of stack) {
    diagnostics.push({
      severity,
      code: 'UNCLOSED_DELIMITER',
      message: `Unclosed "${entry.character}"${options.label ? ` in ${options.label}` : ''}`,
      line: lineOf(source, entry.offset),
      column: columnOf(source, entry.offset),
    });
  }

  return diagnostics;
}

export function indentDiagnostics(source: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const indents: Array<{ width: number; line: number }> = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith('--') || line.trimStart().startsWith('#')) continue;
    const leading = line.match(/^[ \t]*/)?.[0] ?? '';
    if (leading.includes(' ' ) && leading.includes('\t')) {
      diagnostics.push({
        severity: 'error',
        code: 'MIXED_INDENTATION',
        message: 'Mixed tabs and spaces in indentation',
        line: index + 1,
      });
      continue;
    }
    if (leading.includes('\t')) {
      diagnostics.push({
        severity: 'error',
        code: 'TAB_INDENTATION',
        message: 'Tabs are not allowed; use spaces',
        line: index + 1,
      });
      continue;
    }
    if (leading.length > 0) indents.push({ width: leading.length, line: index + 1 });
  }

  if (indents.length > 0) {
    const base = Math.min(...indents.map((entry) => entry.width));
    for (const entry of indents) {
      if (entry.width % base !== 0) {
        diagnostics.push({
          severity: 'warning',
          code: 'INCONSISTENT_INDENTATION',
          message: `Indentation of ${entry.width} is not a multiple of ${base}`,
          line: entry.line,
        });
        break;
      }
    }
  }

  return diagnostics;
}

export function countMatches(source: string, pattern: RegExp): number {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  return [...source.matchAll(new RegExp(pattern.source, flags))].length;
}

export function secretDiagnostics(source: string, patterns: string[] = []): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const defaults = ['sk-', 'sk-ant-', 'AIza', 'ghp_', 'xoxb-', 'xoxp-'];
  const needles = patterns.length > 0 ? patterns : defaults;
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    for (const needle of needles) {
      if (!needle) continue;
      const position = line.indexOf(needle);
      if (position === -1) continue;
      diagnostics.push({
        severity: 'error',
        code: 'HARDCODED_CREDENTIAL',
        message: `Possible hardcoded credential ("${needle}") — use a grant/capability or an environment variable`,
        line: index + 1,
        column: position + 1,
      });
      break;
    }
  }
  return diagnostics;
}

/** Approximate BPE-ish tokenizer used only for the Synoema efficiency check. */
export function approximateTokens(source: string): number {
  const withoutComments = source
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|\s)(#|--|\/\/).*$/, ''))
    .join('\n');
  return withoutComments.match(/[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|[^\s]/g)?.length ?? 0;
}

export function nonCommentLines(source: string): number {
  return source.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !trimmed.startsWith('#') && !trimmed.startsWith('--') && !trimmed.startsWith('//');
  }).length;
}

export function makeDiagnostic(
  severity: Diagnostic['severity'],
  code: string,
  message: string,
  extra: Omit<Diagnostic, 'severity' | 'code' | 'message'> = {},
): Diagnostic {
  return { severity, code, message, ...extra };
}
