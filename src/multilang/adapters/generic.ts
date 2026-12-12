import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

/**
 * Fallback for languages added to config/languages.yaml without a bespoke
 * adapter. It never guesses syntax: only structural checks and an explicit
 * "no generator" error.
 */
export class GenericAdapter extends ConfigAdapter {
  sample(_kind: SampleKind): string {
    throw new Error(
      `No sample generator is registered for "${this.config.id}". Add an adapter in src/multilang/adapters or provide source code.`,
    );
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const { masked, diagnostics } = maskSource(source, {
      lineComments: ['//', '#'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
    });
    return [
      ...diagnostics,
      ...balanceDiagnostics(masked, source, { label: this.config.name, severity: 'warning' }),
      makeDiagnostic(
        'info',
        'GENERIC_ADAPTER',
        `No dedicated validator exists for "${this.config.id}"; only delimiter checks ran`,
      ),
    ];
  }
}
