import type { Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

const OPENER = /^\s*(?:local\s+)?(?:function|if|for|while|do)\b/;

export class LuaAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') return 'print("Hello, World!")\n';
    return [
      'local function add(a, b)',
      '  return a + b',
      'end',
      '',
      'print(add(2, 3))',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['--'],
      blockComments: [['--[[', ']]']],
      singleQuotes: true,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'Lua' }));

    let openers = 0;
    let ends = 0;
    for (const line of masked.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (OPENER.test(line)) openers += 1;
      if (/^end\b/.test(trimmed)) ends += 1;
    }
    if (ends > openers) {
      diagnostics.push(
        makeDiagnostic('error', 'LUA_EXTRA_END', `Found ${ends} end keywords but only ${openers} block openers`),
      );
    } else if (openers > ends) {
      diagnostics.push(
        makeDiagnostic('warning', 'LUA_MISSING_END', `Only ${ends} end keywords for ${openers} block openers`, {
          hint: 'The authoritative check is `luac -p`.',
        }),
      );
    }
    if (/\bgoto\b/.test(masked)) {
      diagnostics.push(makeDiagnostic('info', 'LUA_GOTO', 'goto is Lua 5.2+ syntax; the target is Lua 5.4'));
    }
    if (/\brequire\s*\(/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('info', 'LUA_REQUIRE', 'Program loads modules; ensure they are installed'),
      );
    }
    return diagnostics;
  }
}
