import type { AdapterContext, CommandSpec, Diagnostic, SampleKind, StageName } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

const FOUNDRY_TOML = `[profile.default]
src = '.'
test = '.'
out = 'out'
libs = []
`;

export class SolidityAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return [
        '// SPDX-License-Identifier: MIT',
        'pragma solidity ^0.8.24;',
        '',
        'contract Hello {',
        '    function greet() public pure returns (string memory) {',
        '        return "Hello, World!";',
        '    }',
        '}',
        '',
      ].join('\n');
    }
    return [
      '// SPDX-License-Identifier: MIT',
      'pragma solidity ^0.8.24;',
      '',
      'contract Math {',
      '    function add(uint256 a, uint256 b) public pure returns (uint256) {',
      '        return a + b;',
      '    }',
      '}',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: false,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'Solidity' }));

    if (!/^\s*pragma\s+solidity\s+[^;]+;/m.test(masked)) {
      diagnostics.push(
        makeDiagnostic('error', 'SOLIDITY_PRAGMA', 'Missing `pragma solidity` version declaration', {
          hint: 'Add e.g. `pragma solidity ^0.8.24;` as the first statement.',
        }),
      );
    }
    if (!/^\s*\/\/\s*SPDX-License-Identifier:/m.test(source)) {
      diagnostics.push(
        makeDiagnostic('warning', 'SOLIDITY_SPDX', 'Missing SPDX license identifier'),
      );
    }
    if (!/\b(?:contract|library|interface)\s+[A-Za-z_]\w*/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('error', 'SOLIDITY_CONTRACT', 'No contract, library or interface declaration found'),
      );
    }
    if (/\btx\.origin\b/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'SOLIDITY_TX_ORIGIN', 'tx.origin is discouraged for authorization', {
          hint: 'Use msg.sender instead.',
        }),
      );
    }
    if (/\bselfdestruct\s*\(/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'SOLIDITY_SELFDESTRUCT', 'selfdestruct is deprecated and unsafe'),
      );
    }
    return diagnostics;
  }

  async projectFiles(context: AdapterContext): Promise<Record<string, string>> {
    if (await context.fileExists('foundry.toml')) return {};
    return { 'foundry.toml': FOUNDRY_TOML };
  }

  async resolveCommand(
    stage: StageName,
    context: AdapterContext,
  ): Promise<CommandSpec | null | undefined> {
    // A Solidity contract has no standalone process. `run` means executing the
    // contract test harness; without a test function there is nothing to run.
    if (stage === 'run' || stage === 'test') {
      const hasTest = /\bfunction\s+test[A-Za-z0-9_]*\s*\(/.test(
        maskSource(context.source, { lineComments: ['//'], blockComments: [['/*', '*/']] }).masked,
      );
      if (!hasTest) return null;
      return { argv: ['forge', 'test', '-vv'] };
    }
    return undefined;
  }
}
