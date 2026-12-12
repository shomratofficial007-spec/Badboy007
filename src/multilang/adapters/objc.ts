import type { AdapterContext, CommandSpec, Diagnostic, SampleKind, StageName } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import { balanceDiagnostics, makeDiagnostic, maskSource } from './helpers.ts';

export class ObjectiveCAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return [
        '#import <Foundation/Foundation.h>',
        '',
        'int main(void) {',
        '    @autoreleasepool {',
        '        NSLog(@"Hello, World!");',
        '    }',
        '    return 0;',
        '}',
        '',
      ].join('\n');
    }
    return [
      '#import <Foundation/Foundation.h>',
      '',
      'static NSInteger add(NSInteger a, NSInteger b) {',
      '    return a + b;',
      '}',
      '',
      'int main(void) {',
      '    @autoreleasepool {',
      '        NSLog(@"%ld", (long)add(2, 3));',
      '    }',
      '    return 0;',
      '}',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      tripleQuotes: false,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'Objective-C' }));

    if (!/#import\s+<Foundation\/Foundation\.h>|#import\s+"[^"]+"|@interface\s+[A-Za-z_]/.test(source)) {
      diagnostics.push(
        makeDiagnostic('error', 'OBJC_FOUNDATION', 'No Foundation import or @interface found', {
          hint: 'Add `#import <Foundation/Foundation.h>`.',
        }),
      );
    }
    // ARC is mandatory in this pipeline: manual retain/release hides ownership
    // bugs that the generated code should not introduce.
    for (const message of ['retain', 'release', 'autorelease', 'dealloc']) {
      if (new RegExp(`\\[\\s*[A-Za-z_][A-Za-z0-9_.]*\\s+${message}\\]`).test(masked)) {
        diagnostics.push(
          makeDiagnostic(
            'error',
            'OBJC_MANUAL_RETENTION',
            `Manual memory management (${message}) is not allowed; ARC is required`,
          ),
        );
      }
    }
    if (/\bNSLog\s*\(\s*@"/.test(source) && !/@autoreleasepool\b/.test(source) && /\bmain\s*\(/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'OBJC_NO_AUTORELEASE', 'main() has no @autoreleasepool block'),
      );
    }
    if (!/\bmain\s*\(/.test(masked) && !/@interface\s+[A-Za-z_]/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('error', 'OBJC_NO_ENTRYPOINT', 'No main() function or class interface found'),
      );
    }
    return diagnostics;
  }

  async resolveCommand(
    stage: StageName,
    context: AdapterContext,
  ): Promise<CommandSpec | null | undefined> {
    if (stage !== 'build') return undefined;
    // Inside the Linux Docker fallback the GNUstep flags are always correct,
    // even when the host itself is macOS.
    if (context.executionTarget === 'docker' || context.platform === 'linux') {
      // GNUstep on Debian/Ubuntu keeps its headers under /usr/include/GNUstep.
      return {
        argv: [
          'clang',
          '-fobjc-arc',
          '-fblocks',
          '-D_NATIVE_OBJC_EXCEPTIONS',
          '-fconstant-string-class=NSConstantString',
          '-I/usr/include/GNUstep',
          '{file}',
          '-lgnustep-base',
          '-lobjc',
          '-o',
          '{out}',
        ],
      };
    }
    if (context.platform === 'darwin') {
      return {
        argv: ['clang', '-fobjc-arc', '-fblocks', '{file}', '-framework', 'Foundation', '-o', '{out}'],
      };
    }
    return null;
  }
}
