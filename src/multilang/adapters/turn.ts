import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import {
  balanceDiagnostics,
  countMatches,
  makeDiagnostic,
  maskSource,
  secretDiagnostics,
} from './helpers.ts';

const CREDENTIAL_IDENTIFIER = /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret[_-]?key)\b/i;

export class TurnAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return [
        'turn {',
        '    call("echo", "Hello, World!");',
        '    return "Hello, World!";',
        '}',
        '',
      ].join('\n');
    }
    return [
      'let add = turn(args) {',
      '    return args["a"] + args["b"];',
      '};',
      '',
      'let result = call(add, { "a": 2, "b": 3 });',
      'call("echo", "Result: " + result);',
      'return result;',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['//'],
      singleQuotes: false,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'Turn' }));

    const entrypoint = this.config.validation?.requireEntrypoint ?? 'turn';
    if (!new RegExp(`\\b${entrypoint.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(masked)) {
      diagnostics.push(
        makeDiagnostic('error', 'TURN_ENTRYPOINT', `No \`${entrypoint}\` block found`, {
          hint: 'Turn programs are `turn { ... }` blocks or `let name = turn { ... };`.',
        }),
      );
    }

    // Credentials must never be literals, and must never be written to agent
    // memory (remember/recall). Identity grants keep the raw token in the host.
    diagnostics.push(
      ...secretDiagnostics(source, this.config.validation?.forbiddenCredentialPatterns),
    );
    const memoryWrites = source.match(/\b(?:remember|recall)\s*\(\s*["'][^"']*["']/g) ?? [];
    for (const write of memoryWrites) {
      if (CREDENTIAL_IDENTIFIER.test(write)) {
        diagnostics.push(
          makeDiagnostic(
            'error',
            'TURN_CREDENTIAL_IN_MEMORY',
            'Credentials must not be stored in Turn agent memory',
            { hint: 'Use `grant identity::<provider>("scope")` and pass the opaque handle; the host injects the token.' },
          ),
        );
      }
    }
    if (CREDENTIAL_IDENTIFIER.test(masked)) {
      const hasGrant = /\bgrant\s+identity::[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(masked);
      if (this.config.validation?.requireCapabilityForSecrets && !hasGrant) {
        diagnostics.push(
          makeDiagnostic(
            'error',
            'TURN_MISSING_CAPABILITY',
            'Credential-like names require an identity capability grant',
            { hint: 'Never read raw secrets; request a capability with `grant identity::...`. A secret in a prompt is exfiltrable.' },
          ),
        );
      }
    }

    if (
      this.config.validation?.requireMailboxReceiveForSpawn &&
      /\bspawn_link\s+turn\b/.test(masked) &&
      !/\breceive\b/.test(masked)
    ) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'TURN_SPAWN_NO_RECEIVE',
          'spawn_link requires a `receive` mailbox wait in the parent',
          { hint: 'Consume the ExitSignal with `let msg = receive;` and handle success/failure.' },
        ),
      );
    }
    return diagnostics;
  }

  protected override meta(source: string): Record<string, unknown> {
    return {
      actors: countMatches(source, /\bturn\s*(?:\([^)]*\)\s*)?\{/g),
      spawns: countMatches(source, /\bspawn_(?:link|each)\s+/g),
      hasMailbox: /\breceive\b/.test(source),
      hasIdentityGrant: /\bgrant\s+identity::/.test(source),
    };
  }
}
