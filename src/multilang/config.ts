import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse as parseYaml } from 'yaml';

import type {
  CommandSpec,
  ConfigStage,
  Diagnostic,
  LanguageConfig,
  LanguageFamily,
  LanguageStatus,
  LanguagesConfig,
  ValidationConfig,
} from './types.ts';

const FAMILIES: readonly LanguageFamily[] = ['compiled', 'interpreted', 'ai-native'];
const STATUSES: readonly LanguageStatus[] = ['stable', 'experimental', 'prototype'];
const STAGE_KEYS: readonly ConfigStage[] = [
  'prepare',
  'syntax',
  'build',
  'run',
  'lint',
  'test',
];
const OPTIONAL_STAGES = new Set(['syntax', 'build', 'run', 'lint', 'test']);
const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
];

export class LanguageConfigError extends Error {
  readonly diagnostics: Diagnostic[];

  constructor(diagnostics: Diagnostic[]) {
    super(diagnostics.map((item) => `${item.code}: ${item.message}`).join('\n'));
    this.name = 'LanguageConfigError';
    this.diagnostics = diagnostics;
  }
}

/**
 * Locate the registry by walking up from this module (covers src/multilang,
 * dist layouts and direct `node src/multilang/cli.ts` runs) and finally from
 * the current working directory.
 */
export function defaultConfigPath(): string {
  const candidates: string[] = [];
  let directory = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    candidates.push(join(directory, 'config', 'languages.yaml'));
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  candidates.push(resolve(process.cwd(), 'config', 'languages.yaml'));

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

export async function loadLanguagesConfig(path = defaultConfigPath()): Promise<LanguagesConfig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new LanguageConfigError([
      {
        severity: 'error',
        code: 'CONFIG_READ_FAILED',
        message: `Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
      },
    ]);
  }
  return parseLanguagesConfig(text);
}

export function parseLanguagesConfig(text: string): LanguagesConfig {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    const line =
      typeof (error as { linePos?: Array<{ line: number }> }).linePos?.[0]?.line === 'number'
        ? (error as { linePos: Array<{ line: number }> }).linePos[0].line
        : undefined;
    throw new LanguageConfigError([
      {
        severity: 'error',
        code: 'YAML_PARSE_ERROR',
        message: error instanceof Error ? error.message : String(error),
        line,
      },
    ]);
  }
  return validateLanguagesConfig(raw);
}

export function validateLanguagesConfig(raw: unknown): LanguagesConfig {
  const diagnostics: Diagnostic[] = [];
  const root = asRecord(raw, 'config', diagnostics);
  if (!root) throw new LanguageConfigError(diagnostics);

  if (root.version !== 1) {
    diagnostics.push({
      severity: 'error',
      code: 'CONFIG_VERSION',
      message: 'config version must be 1',
    });
  }

  const defaultsRaw = asRecord(root.defaults, 'defaults', diagnostics) ?? {};
  const defaults = {
    timeoutMs: positiveInt(defaultsRaw.timeoutMs, 120000, 'defaults.timeoutMs', diagnostics),
    maxOutputBytes: positiveInt(
      defaultsRaw.maxOutputBytes,
      65536,
      'defaults.maxOutputBytes',
      diagnostics,
    ),
    maxSourceBytes: positiveInt(
      defaultsRaw.maxSourceBytes,
      262144,
      'defaults.maxSourceBytes',
      diagnostics,
    ),
    network: defaultsRaw.network === true,
    sandbox: defaultsRaw.sandbox !== false,
  };

  const languageRows = asArray(root.languages, 'languages', diagnostics);
  const languages: LanguageConfig[] = [];
  const ids = new Set<string>();
  const extensions = new Map<string, string>();

  for (let index = 0; index < languageRows.length; index += 1) {
    const language = parseLanguage(languageRows[index], index, diagnostics);
    if (!language) continue;

    if (ids.has(language.id)) {
      diagnostics.push({
        severity: 'error',
        code: 'DUPLICATE_LANGUAGE_ID',
        message: `duplicate language id "${language.id}"`,
      });
    }
    ids.add(language.id);

    const seenExact = new Set<string>();
    for (const extension of language.extensions) {
      if (seenExact.has(extension)) {
        diagnostics.push({
          severity: 'error',
          code: 'DUPLICATE_EXTENSION',
          message: `extension ${extension} is listed twice for ${language.id}`,
        });
      }
      seenExact.add(extension);
      // The router matches extensions case-insensitively, so `.R` of one
      // language and `.r` of another would silently collide there. Case
      // variants owned by the same language (R's `.R`/`.r`) stay legal.
      const key = extension.toLowerCase();
      const previous = extensions.get(key);
      if (previous && previous !== language.id) {
        diagnostics.push({
          severity: 'error',
          code: 'DUPLICATE_EXTENSION',
          message: `extension ${extension} is claimed by both ${previous} and ${language.id}`,
        });
      }
      extensions.set(key, language.id);
    }

    languages.push(language);
  }

  if (languages.length === 0) {
    diagnostics.push({
      severity: 'error',
      code: 'NO_LANGUAGES',
      message: 'at least one language must be configured',
    });
  }

  for (const language of languages) {
    if (!language.docs.length) {
      diagnostics.push({
        severity: 'warning',
        code: 'MISSING_DOCS',
        message: `${language.id} has no documentation links`,
      });
    }
    if (language.fallback.order.includes('transpile') && !language.fallback.transpileTo) {
      diagnostics.push({
        severity: 'error',
        code: 'MISSING_TRANSPILE_TARGET',
        message: `${language.id} requests a transpilation fallback without fallback.transpileTo`,
      });
    }
  }

  if (diagnostics.some((item) => item.severity === 'error')) {
    throw new LanguageConfigError(diagnostics);
  }

  return { version: 1, defaults, languages };
}

function parseLanguage(row: unknown, index: number, diagnostics: Diagnostic[]): LanguageConfig | null {
  const where = `languages[${index}]`;
  const record = asRecord(row, where, diagnostics);
  if (!record) return null;

  const id = requiredString(record.id, `${where}.id`, diagnostics);
  if (!id || !/^[a-z][a-z0-9-]*$/.test(id)) {
    diagnostics.push({
      severity: 'error',
      code: 'INVALID_LANGUAGE_ID',
      message: `${where}.id must be lowercase kebab-case`,
    });
    if (!id) return null;
  }

  const family = requiredString(record.family, `${where}.family`, diagnostics) as LanguageFamily | null;
  if (family && !FAMILIES.includes(family)) {
    diagnostics.push({
      severity: 'error',
      code: 'INVALID_FAMILY',
      message: `${where}.family must be one of ${FAMILIES.join(', ')}`,
    });
  }

  const status = (requiredString(record.status, `${where}.status`, diagnostics) ??
    'experimental') as LanguageStatus;
  if (!STATUSES.includes(status)) {
    diagnostics.push({
      severity: 'error',
      code: 'INVALID_STATUS',
      message: `${where}.status must be one of ${STATUSES.join(', ')}`,
    });
  }

  const extensionList = stringArray(record.extensions, `${where}.extensions`, diagnostics);
  for (const extension of extensionList) {
    if (!extension.startsWith('.') || extension.length < 2) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_EXTENSION',
        message: `${where}.extensions entry "${extension}" must start with a dot`,
      });
    }
  }

  const toolchainRecord = asRecord(record.toolchain, `${where}.toolchain`, diagnostics) ?? {};
  const toolchain = {
    binaries: stringArray(toolchainRecord.binaries, `${where}.toolchain.binaries`, diagnostics),
    versionArgs: optionalStringArray(
      toolchainRecord.versionArgs,
      `${where}.toolchain.versionArgs`,
      diagnostics,
    ),
    install: requiredString(toolchainRecord.install, `${where}.toolchain.install`, diagnostics) ?? '',
  };
  if (!toolchain.binaries.length) {
    diagnostics.push({
      severity: 'error',
      code: 'MISSING_BINARIES',
      message: `${where}.toolchain.binaries is empty`,
    });
  }
  for (const [binaryIndex, binary] of toolchain.binaries.entries()) {
    if (!binary.trim()) {
      diagnostics.push({
        severity: 'error',
        code: 'MISSING_BINARIES',
        message: `${where}.toolchain.binaries[${binaryIndex}] must be a non-empty string`,
      });
    }
  }

  const commands = parseCommands(record.commands, `${where}.commands`, diagnostics);

  const dockerRecord = asRecord(record.docker, `${where}.docker`, diagnostics) ?? {};
  const docker = {
    image: optionalString(dockerRecord.image) ?? '',
    network: dockerRecord.network === true,
    setup: arrayOfStringArrays(dockerRecord.setup, `${where}.docker.setup`, diagnostics),
  };
  const fallbackRecord = asRecord(record.fallback, `${where}.fallback`, diagnostics) ?? {};
  const order = stringArray(fallbackRecord.order, `${where}.fallback.order`, diagnostics);
  const allowedOrder = new Set(['local', 'docker', 'transpile']);
  for (const entry of order) {
    if (!allowedOrder.has(entry)) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_FALLBACK',
        message: `${where}.fallback.order contains unsupported strategy "${entry}"`,
      });
    }
  }
  if (!order.length) {
    diagnostics.push({
      severity: 'error',
      code: 'EMPTY_FALLBACK',
      message: `${where}.fallback.order must not be empty`,
    });
  }

  const fallback = {
    order: order as Array<'local' | 'docker' | 'transpile'>,
    transpileTo: optionalString(fallbackRecord.transpileTo),
    notes: requiredString(fallbackRecord.notes, `${where}.fallback.notes`, diagnostics) ?? '',
  };

  // Validator-only languages (closed-source or research toolchains) may have
  // no Docker fallback, but every Docker fallback must name a real image.
  if (fallback.order.includes('docker') && !docker.image) {
    diagnostics.push({
      severity: 'error',
      code: 'MISSING_DOCKER_IMAGE',
      message: `${where}.docker.image is required when fallback.order includes docker`,
    });
  }
  if (!fallback.order.includes('docker') && docker.image) {
    diagnostics.push({
      severity: 'warning',
      code: 'UNUSED_DOCKER_IMAGE',
      message: `${where}.docker.image is set but docker is not in fallback.order`,
    });
  }

  const validationRaw = asRecord(record.validation, `${where}.validation`, diagnostics);
  const validation = validationRaw
    ? parseValidation(validationRaw, `${where}.validation`, diagnostics)
    : undefined;

  const optional = stringArray(record.optional, `${where}.optional`, diagnostics);
  for (const stage of optional) {
    if (!OPTIONAL_STAGES.has(stage)) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_OPTIONAL_STAGE',
        message: `${where}.optional contains unknown stage "${stage}"`,
      });
    }
  }

  const language: LanguageConfig = {
    id,
    name: requiredString(record.name, `${where}.name`, diagnostics) ?? id,
    family: family ?? 'interpreted',
    status,
    extensions: extensionList,
    shebangs: stringArray(record.shebangs, `${where}.shebangs`, diagnostics),
    markers: stringArray(record.markers, `${where}.markers`, diagnostics),
    entrypoint: requiredString(record.entrypoint, `${where}.entrypoint`, diagnostics) ?? `main.${id}`,
    toolchain,
    commands,
    optional,
    docker,
    fallback,
    docs: stringArray(record.docs, `${where}.docs`, diagnostics),
    limits: stringArray(record.limits, `${where}.limits`, diagnostics),
  };

  if (record.runWithBundler !== undefined && record.runWithBundler !== null) {
    const bundler = asRecord(record.runWithBundler, `${where}.runWithBundler`, diagnostics);
    if (bundler) {
      const argv = commandArgv(bundler.argv, `${where}.runWithBundler.argv`, diagnostics);
      if (argv) {
        language.runWithBundler = {
          argv,
          requires: stringArray(bundler.requires, `${where}.runWithBundler.requires`, diagnostics),
        };
      }
    }
  }

  if (validation) language.validation = validation;

  for (const [key, spec] of Object.entries(commands)) {
    const specs = Array.isArray(spec) ? spec : spec ? [spec] : [];
    for (const item of specs) {
      if (!item) continue;
      assertNoShellInExecutable(item.argv[0], `${where}.commands.${key}`, diagnostics);
    }
  }

  if (docker.setup.some((argv) => argv.length === 0)) {
    diagnostics.push({
      severity: 'error',
      code: 'EMPTY_DOCKER_SETUP',
      message: `${where}.docker.setup contains an empty command`,
    });
  }

  const serialized = JSON.stringify(record);
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(serialized)) {
      diagnostics.push({
        severity: 'error',
        code: 'SECRET_IN_CONFIG',
        message: `${where} looks like it contains a hardcoded credential`,
      });
    }
  }

  return language;
}

function parseCommands(
  raw: unknown,
  where: string,
  diagnostics: Diagnostic[],
): LanguageConfig['commands'] {
  const record = asRecord(raw, where, diagnostics) ?? {};
  const commands: LanguageConfig['commands'] = {};
  for (const [key, value] of Object.entries(record)) {
    if (!STAGE_KEYS.includes(key as ConfigStage)) {
      diagnostics.push({
        severity: 'warning',
        code: 'UNKNOWN_COMMAND_KEY',
        message: `${where}.${key} is not a known stage`,
      });
      continue;
    }
    if (value === null || value === undefined) {
      commands[key as ConfigStage] = null;
      continue;
    }
    if (Array.isArray(value)) {
      const specs = value
        .map((item, index) => parseCommand(item, `${where}.${key}[${index}]`, diagnostics))
        .filter((item): item is CommandSpec => item !== null);
      commands[key as ConfigStage] = specs;
    } else {
      commands[key as ConfigStage] = parseCommand(value, `${where}.${key}`, diagnostics);
    }
  }
  return commands;
}

function parseCommand(raw: unknown, where: string, diagnostics: Diagnostic[]): CommandSpec | null {
  const record = asRecord(raw, where, diagnostics);
  if (!record) return null;
  const argv = commandArgv(record.argv, `${where}.argv`, diagnostics);
  if (!argv) return null;
  return {
    argv,
    optional: record.optional === true,
    timeoutMs: typeof record.timeoutMs === 'number' ? record.timeoutMs : undefined,
    stdin: typeof record.stdin === 'string' ? record.stdin : undefined,
  };
}

function parseValidation(
  record: Record<string, unknown>,
  where: string,
  diagnostics: Diagnostic[],
): ValidationConfig {
  const result: ValidationConfig = {};
  const stringKeys: Array<keyof ValidationConfig> = [
    'entrypointPattern',
    'requireEntrypoint',
  ];
  const stringArrayKeys: Array<keyof ValidationConfig> = [
    'bannedKeywords',
    'forbiddenCredentialPatterns',
    'irreversiblePatterns',
    'allowedIntents',
    'allowedStatements',
  ];
  const booleanKeys: Array<keyof ValidationConfig> = [
    'requireConsistentIndent',
    'requireCapabilityForSecrets',
    'requireMailboxReceiveForSpawn',
    'requireToolRegistry',
    'requireApprovalForIrreversible',
    'autoparallelizePureCalls',
    'requirePronounResolution',
    'rejectUnknownIdentifiers',
  ];
  const numberKeys: Array<keyof ValidationConfig> = ['tokenBudgetRatio', 'ambiguousConfidenceThreshold'];

  for (const key of stringKeys) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_VALIDATION_FIELD',
        message: `${where}.${key} must be a string`,
      });
      continue;
    }
    (result as Record<string, unknown>)[key] = value;
  }

  for (const key of stringArrayKeys) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    (result as Record<string, unknown>)[key] = stringArray(value, `${where}.${key}`, diagnostics);
  }

  for (const key of booleanKeys) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'boolean') {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_VALIDATION_FIELD',
        message: `${where}.${key} must be a boolean`,
      });
      continue;
    }
    (result as Record<string, unknown>)[key] = value;
  }

  for (const key of numberKeys) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_VALIDATION_FIELD',
        message: `${where}.${key} must be a positive number`,
      });
      continue;
    }
    (result as Record<string, unknown>)[key] = value;
  }

  return result;
}

function commandArgv(raw: unknown, where: string, diagnostics: Diagnostic[]): string[] | null {
  const values = stringArray(raw, where, diagnostics);
  if (!values.length) {
    diagnostics.push({ severity: 'error', code: 'EMPTY_COMMAND', message: `${where} is empty` });
    return null;
  }
  return values;
}

function assertNoShellInExecutable(
  executable: string | undefined,
  where: string,
  diagnostics: Diagnostic[],
): void {
  if (!executable) return;
  if (executable.startsWith('{')) return;
  if (/[;&|<>`$]/.test(executable)) {
    diagnostics.push({
      severity: 'error',
      code: 'SHELL_IN_EXECUTABLE',
      message: `${where} executable "${executable}" must not contain shell syntax`,
    });
  }
}

function asRecord(raw: unknown, where: string, diagnostics: Diagnostic[]): Record<string, unknown> | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({
      severity: 'error',
      code: 'EXPECTED_MAPPING',
      message: `${where} must be a mapping`,
    });
    return null;
  }
  return raw as Record<string, unknown>;
}

function asArray(raw: unknown, where: string, diagnostics: Diagnostic[]): unknown[] {
  if (!Array.isArray(raw)) {
    diagnostics.push({
      severity: 'error',
      code: 'EXPECTED_SEQUENCE',
      message: `${where} must be a sequence`,
    });
    return [];
  }
  return raw;
}

function stringArray(raw: unknown, where: string, diagnostics: Diagnostic[]): string[] {
  if (raw === undefined || raw === null) return [];
  const values = asArray(raw, where, diagnostics);
  const result: string[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (typeof value !== 'string') {
      diagnostics.push({
        severity: 'error',
        code: 'EXPECTED_STRING',
        message: `${where}[${index}] must be a string`,
      });
      continue;
    }
    result.push(value);
  }
  return result;
}

function optionalStringArray(
  raw: unknown,
  where: string,
  diagnostics: Diagnostic[],
): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  return stringArray(raw, where, diagnostics);
}

function arrayOfStringArrays(raw: unknown, where: string, diagnostics: Diagnostic[]): string[][] {
  if (raw === undefined || raw === null) return [];
  const values = asArray(raw, where, diagnostics);
  return values.map((value, index) => stringArray(value, `${where}[${index}]`, diagnostics));
}

function requiredString(raw: unknown, where: string, diagnostics: Diagnostic[]): string | null {
  if (typeof raw !== 'string' || !raw.trim()) {
    diagnostics.push({
      severity: 'error',
      code: 'EXPECTED_STRING',
      message: `${where} must be a non-empty string`,
    });
    return null;
  }
  return raw.trim();
}

function optionalString(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function positiveInt(raw: unknown, fallback: number, where: string, diagnostics: Diagnostic[]): number {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
    diagnostics.push({
      severity: 'error',
      code: 'EXPECTED_POSITIVE_INT',
      message: `${where} must be a positive integer`,
    });
    return fallback;
  }
  return raw;
}
