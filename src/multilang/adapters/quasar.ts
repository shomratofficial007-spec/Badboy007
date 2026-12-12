import type { Diagnostic, SampleKind, TranspileResult } from '../types.ts';
import { ConfigAdapter } from './base.ts';
import {
  balanceDiagnostics,
  lineOf,
  makeDiagnostic,
  maskSource,
} from './helpers.ts';

export interface QuasarTool {
  name: string;
  irreversible: boolean;
  line: number;
}

const TOOL_DECLARATION = /^\s*tool\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*(irreversible|pure))?\s*$/gm;
const FUNCTION_DECLARATION = /^(\s*)def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*:\s*$/;
const APPROVAL = /^\s*approve\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/;
const CALL = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
const NON_TOOL_CALLS = new Set([
  'approve',
  'def',
  'print',
  'len',
  'str',
  'int',
  'float',
  'range',
  'list',
  'dict',
  'set',
  'tuple',
  'sum',
  'min',
  'max',
  'abs',
  'sorted',
  'enumerate',
  'zip',
]);

export function parseQuasarTools(source: string): QuasarTool[] {
  const tools: QuasarTool[] = [];
  for (const match of source.matchAll(TOOL_DECLARATION)) {
    const offset = match.index ?? 0;
    tools.push({
      name: match[1],
      irreversible: (match[2] ?? 'pure') === 'irreversible',
      line: lineOf(source, offset),
    });
  }
  return tools;
}

interface FunctionBlock {
  name: string;
  startLine: number;
  body: Array<{ line: string; number: number }>;
}

function functionBlocks(source: string): FunctionBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: FunctionBlock[] = [];
  let current: FunctionBlock | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(FUNCTION_DECLARATION);
    if (match) {
      if (current) blocks.push(current);
      current = { name: match[2], startLine: index + 1, body: [] };
      continue;
    }
    if (current) {
      if (lines[index].trim() !== '' && !/^\s/.test(lines[index])) {
        blocks.push(current);
        current = null;
      } else {
        current.body.push({ line: lines[index], number: index + 1 });
      }
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function isIrreversibleTool(
  name: string,
  tools: QuasarTool[],
  patterns: string[],
): boolean {
  const declared = tools.find((tool) => tool.name === name);
  if (declared) return declared.irreversible;
  return patterns.some((pattern) => name.startsWith(pattern));
}

export function validateQuasarSource(
  source: string,
  patterns: string[],
  requireRegistry: boolean,
): { diagnostics: Diagnostic[]; tools: QuasarTool[]; pureFunctions: string[] } {
  const diagnostics: Diagnostic[] = [];
  const tools = parseQuasarTools(source);
  const { masked, diagnostics: maskProblems } = maskSource(source, {
    lineComments: ['#'],
    singleQuotes: true,
    tripleQuotes: true,
  });
  diagnostics.push(...maskProblems, ...balanceDiagnostics(masked, source, { label: 'Quasar' }));

  if (requireRegistry && tools.length === 0) {
    diagnostics.push(
      makeDiagnostic('error', 'QUASAR_TOOL_REGISTRY', 'No `tool <name>: irreversible` registry declaration found', {
        hint: 'Quasar requires an explicit tool registry so access control can be analysed.',
      }),
    );
  }

  const pureFunctions: string[] = [];
  for (const block of functionBlocks(source)) {
    const approved = new Set<string>();
    let touchesTool = false;
    for (const entry of block.body) {
      const approval = entry.line.match(APPROVAL);
      if (approval) {
        approved.add(approval[1]);
        touchesTool = true;
        continue;
      }
      if (/^\s*print\s*\(/.test(entry.line)) {
        touchesTool = true;
      }
      for (const match of entry.line.matchAll(CALL)) {
        const name = match[1];
        if (NON_TOOL_CALLS.has(name) || name === block.name) continue;
        if (!isIrreversibleTool(name, tools, patterns)) continue;
        touchesTool = true;
        if (!approved.has(name)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              'QUASAR_IRREVERSIBLE_WITHOUT_APPROVAL',
              `Irreversible tool "${name}" is called without a preceding approval gate`,
              {
                line: entry.number,
                hint: `Add \`approve ${name}\` before the call; Quasar batches approvals per function.`,
              },
            ),
          );
        }
      }
    }
    if (!touchesTool) pureFunctions.push(block.name);
  }

  // Top-level irreversible calls need the same preceding approval as calls
  // inside a function; the per-function scan above does not cover them.
  const linesInFunctions = new Set<number>();
  for (const block of functionBlocks(source)) {
    linesInFunctions.add(block.startLine);
    for (const entry of block.body) linesInFunctions.add(entry.number);
  }
  const topLevelApproved = new Set<string>();
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const lineNumber = index + 1;
    if (linesInFunctions.has(lineNumber)) continue;
    const approval = line.match(APPROVAL);
    if (approval) {
      topLevelApproved.add(approval[1]);
      continue;
    }
    for (const match of line.matchAll(CALL)) {
      const name = match[1];
      if (NON_TOOL_CALLS.has(name)) continue;
      if (!isIrreversibleTool(name, tools, patterns)) continue;
      if (!topLevelApproved.has(name)) {
        diagnostics.push(
          makeDiagnostic(
            'error',
            'QUASAR_IRREVERSIBLE_WITHOUT_APPROVAL',
            `Irreversible tool "${name}" is called without a preceding approval gate`,
            {
              line: lineNumber,
              hint: `Add \`approve ${name}\` before the call; Quasar batches approvals per function.`,
            },
          ),
        );
      }
    }
  }

  for (const block of functionBlocks(source)) {
    for (const entry of block.body) {
      const approval = entry.line.match(APPROVAL);
      if (approval && !tools.some((tool) => tool.name === approval[1])) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            'QUASAR_APPROVAL_UNKNOWN_TOOL',
            `Approval references undeclared tool "${approval[1]}"`,
            { line: entry.number },
          ),
        );
      }
    }
  }

  return { diagnostics, tools, pureFunctions };
}

export function transpileQuasar(source: string, patterns: string[] = []): TranspileResult {
  const { diagnostics, tools, pureFunctions } = validateQuasarSource(source, patterns, true);
  if (diagnostics.some((item) => item.severity === 'error')) {
    return { ok: false, language: 'python', code: '', diagnostics, meta: { tools, pureFunctions } };
  }

  // Emit a real Python literal dict: JSON `true`/`false` are not Python and
  // would raise NameError when the generated program runs.
  const toolsLiteral = `{${tools
    .map((tool) => `${JSON.stringify(tool.name)}: {"irreversible": ${tool.irreversible ? 'True' : 'False'}}`)
    .join(', ')}}`;
  const header = [
    '# Generated by Badboy AI from Quasar source. Do not edit by hand.',
    'import os',
    '',
    `TOOLS = ${toolsLiteral}`,
    '',
    'def _approved_tools():',
    '    return {item.strip() for item in os.environ.get("QUASAR_APPROVED_TOOLS", "").split(",") if item.strip()}',
    '',
    'def _require_approval(name):',
    '    if name not in _approved_tools():',
    '        raise PermissionError(f"Quasar: tool {name!r} requires approval; add it to QUASAR_APPROVED_TOOLS")',
    '',
  ];
  for (const tool of tools) {
    header.push(`def ${tool.name}(*args, **kwargs):`);
    if (tool.irreversible) header.push(`    _require_approval(${JSON.stringify(tool.name)})`);
    header.push(
      `    raise RuntimeError("Quasar sandbox: external tool " + ${JSON.stringify(tool.name)} + " is stubbed")`,
      '',
    );
  }

  const output: string[] = [];
  let inToolBlock = false;
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*tool\s+[A-Za-z_][A-Za-z0-9_]*\s*(?::\s*(?:irreversible|pure))?\s*$/.test(line)) {
      inToolBlock = true;
      continue;
    }
    if (inToolBlock) {
      if (line.trim() === '' || /^\s/.test(line)) continue;
      inToolBlock = false;
    }
    const approval = line.match(APPROVAL);
    if (approval) {
      // The approval gate is verified at transpile time above. Emitting a
      // runtime env check here would make approved programs fail unless the
      // caller also exports QUASAR_APPROVED_TOOLS; irreversible tool stubs
      // still enforce that check when a tool is actually called.
      const indent = line.match(/^\s*/)?.[0] ?? '';
      output.push(`${indent}pass  # Quasar approval gate for ${approval[1]} (verified at transpile time)`);
      continue;
    }
    output.push(line);
  }

  return {
    ok: true,
    language: 'python',
    code: `${header.join('\n')}\n${output.join('\n').trim()}\n`,
    diagnostics,
    meta: { tools: tools.map((tool) => tool.name), pureFunctions },
  };
}

export class QuasarAdapter extends ConfigAdapter {
  sample(kind: SampleKind): string {
    if (kind === 'hello') {
      return [
        'tool send_email: irreversible',
        '',
        'def greet(name):',
        '    return "Hello, " + name',
        '',
        'print(greet("World"))',
        '',
      ].join('\n');
    }
    return [
      'tool send_email: irreversible',
      '',
      'def welcome(name):',
      '    approve send_email',
      '    return "Hello, " + name',
      '',
      'print(welcome("Ada"))',
      '',
    ].join('\n');
  }

  protected validateLanguage(source: string): Diagnostic[] {
    return validateQuasarSource(
      source,
      this.config.validation?.irreversiblePatterns ?? [],
      this.config.validation?.requireToolRegistry !== false,
    ).diagnostics;
  }

  transpile(source: string): TranspileResult {
    return transpileQuasar(source, this.config.validation?.irreversiblePatterns ?? []);
  }

  protected override meta(source: string): Record<string, unknown> {
    const parsed = validateQuasarSource(
      source,
      this.config.validation?.irreversiblePatterns ?? [],
      this.config.validation?.requireToolRegistry !== false,
    );
    return {
      tools: parsed.tools.map((tool) => tool.name),
      pureFunctions: this.config.validation?.autoparallelizePureCalls ? parsed.pureFunctions : [],
    };
  }
}
