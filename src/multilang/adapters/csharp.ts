import type { AdapterContext, Diagnostic, SampleKind } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import {
  balanceDiagnostics,
  countMatches,
  makeDiagnostic,
  maskSource,
} from './helpers.ts';

const PROJECT_FILE = `\uFEFF<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net8.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
    <TreatWarningsAsErrors>false</TreatWarningsAsErrors>
  </PropertyGroup>
</Project>
`;

export class CSharpAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return ['using System;', '', 'Console.WriteLine("Hello, World!");', ''].join('\n');
    }
    return [
      'using System;',
      '',
      'static int Add(int a, int b) => a + b;',
      '',
      'Console.WriteLine(Add(2, 3));',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const { masked, diagnostics: maskProblems } = maskSource(source, {
      lineComments: ['//'],
      blockComments: [['/*', '*/']],
      singleQuotes: true,
      tripleQuotes: true,
    });
    diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'C#' }));

    const hasMain = /\bstatic\s+(?:async\s+)?(?:void|int|Task(?:<int>)?)\s+Main\s*\(/.test(masked);
    const hasTopLevel = masked
      .split(/\r?\n/)
      .some((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('using ') || trimmed.startsWith('namespace ')) return false;
        if (/^(public|internal|private|static|sealed|abstract|partial)\b.*\b(class|record|struct|interface)\b/.test(trimmed)) {
          return false;
        }
        if (/^[[\]]/.test(trimmed)) return false;
        return /;\s*$/.test(trimmed) || /^(if|for|foreach|while|switch|try)\b/.test(trimmed);
      });

    if (!hasMain && !hasTopLevel) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'CSHARP_ENTRYPOINT',
          'No Main method and no top-level statements were found',
          { hint: 'Add `static void Main()` or a top-level statement such as Console.WriteLine(...).' },
        ),
      );
    }
    if (hasMain && hasTopLevel) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'CSHARP_MIXED_ENTRYPOINT',
          'Top-level statements cannot be combined with an explicit Main method',
        ),
      );
    }
    if (/\bConsole\./.test(masked) && !/using\s+System\s*;/.test(masked)) {
      diagnostics.push(
        makeDiagnostic('warning', 'CSHARP_MISSING_USING', 'Console is used without `using System;`'),
      );
    }
    return diagnostics;
  }

  async projectFiles(context: AdapterContext): Promise<Record<string, string>> {
    if (await context.fileExists('multilang.csproj')) return {};
    return { 'multilang.csproj': PROJECT_FILE };
  }

  protected override meta(source: string): Record<string, unknown> {
    return {
      classes: countMatches(source, /\b(?:class|record|struct)\s+[A-Za-z_]/g),
      asyncMethods: countMatches(source, /\basync\s+/g),
    };
  }
}
