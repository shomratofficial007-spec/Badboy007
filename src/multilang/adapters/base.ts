import { basename } from 'node:path';

import type {
  Diagnostic,
  LanguageAdapter,
  LanguageConfig,
  SampleKind,
  ValidationResult,
} from '../types.ts';
import { makeDiagnostic } from './helpers.ts';

export abstract class ConfigAdapter implements LanguageAdapter {
  readonly config: LanguageConfig;

  constructor(config: LanguageConfig) {
    this.config = config;
  }

  validate(source: string): ValidationResult {
    const diagnostics: Diagnostic[] = [];
    if (!source.trim()) {
      diagnostics.push(
        makeDiagnostic('error', 'EMPTY_SOURCE', 'The program is empty', {
          hint: `Generate a ${this.config.name} program with an entry point.`,
        }),
      );
    }
    if (source.includes('\u0000')) {
      diagnostics.push(
        makeDiagnostic('error', 'NUL_BYTE', 'Source contains a NUL byte and is not text'),
      );
    }
    if (source.length > 1_000_000) {
      diagnostics.push(
        makeDiagnostic('error', 'SOURCE_TOO_LARGE', 'Source exceeds 1,000,000 characters'),
      );
    }

    if (diagnostics.length === 0) {
      diagnostics.push(...this.validateLanguage(source));
    }

    return {
      ok: diagnostics.every((item) => item.severity !== 'error'),
      diagnostics,
      meta: this.meta(source),
    };
  }

  filename(_kind: SampleKind): string {
    const entry = basename(this.config.entrypoint);
    if (entry.includes('.')) return entry;
    return `${entry}${this.config.extensions[0] ?? '.txt'}`;
  }

  protected validateLanguage(_source: string): Diagnostic[] {
    return [];
  }

  protected meta(_source: string): Record<string, unknown> | undefined {
    return undefined;
  }

  abstract sample(kind: SampleKind): string;
}
