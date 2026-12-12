/** Shared types for the Badboy AI multi-language pipeline. */

export type LanguageId = string;
export type StageName = 'generate' | 'validate' | 'build' | 'run' | 'test';
export type ConfigStage = Exclude<StageName, 'generate'> | 'prepare' | 'syntax' | 'lint';
export type Severity = 'error' | 'warning' | 'info';
export type ExecutorKind = 'none' | 'local' | 'docker' | 'transpile';
export type StageStatus = 'passed' | 'failed' | 'skipped' | 'unsupported';
export type LanguageFamily = 'compiled' | 'interpreted' | 'ai-native';
export type LanguageStatus = 'stable' | 'experimental' | 'prototype';
export type SampleKind = 'hello' | 'function';

export interface Diagnostic {
  severity: Severity;
  code: string;
  message: string;
  line?: number;
  column?: number;
  hint?: string;
}

export interface ValidationResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  meta?: Record<string, unknown>;
}

export interface CommandSpec {
  argv: string[];
  optional?: boolean;
  timeoutMs?: number;
  /** Trusted text written to the command's stdin (never user source). */
  stdin?: string;
}

export interface ToolchainConfig {
  binaries: string[];
  versionArgs?: string[];
  install: string;
}

export interface DockerConfig {
  image: string;
  network: boolean;
  setup: string[][];
}

export interface FallbackConfig {
  order: Array<'local' | 'docker' | 'transpile'>;
  transpileTo?: string;
  notes: string;
}

export interface ValidationConfig {
  entrypointPattern?: string;
  bannedKeywords?: string[];
  requireConsistentIndent?: boolean;
  tokenBudgetRatio?: number;
  requireEntrypoint?: string;
  forbiddenCredentialPatterns?: string[];
  requireCapabilityForSecrets?: boolean;
  requireMailboxReceiveForSpawn?: boolean;
  requireToolRegistry?: boolean;
  irreversiblePatterns?: string[];
  requireApprovalForIrreversible?: boolean;
  autoparallelizePureCalls?: boolean;
  ambiguousConfidenceThreshold?: number;
  allowedIntents?: string[];
  requirePronounResolution?: boolean;
  allowedStatements?: string[];
  rejectUnknownIdentifiers?: boolean;
}

export interface LanguageConfig {
  id: LanguageId;
  name: string;
  family: LanguageFamily;
  status: LanguageStatus;
  extensions: string[];
  shebangs: string[];
  markers: string[];
  entrypoint: string;
  toolchain: ToolchainConfig;
  commands: Partial<Record<ConfigStage, CommandSpec | CommandSpec[] | null>>;
  optional: string[];
  runWithBundler?: {
    argv: string[];
    requires: string[];
  };
  docker: DockerConfig;
  fallback: FallbackConfig;
  validation?: ValidationConfig;
  docs: string[];
  limits: string[];
}

export interface LanguagesConfig {
  version: number;
  defaults: {
    timeoutMs: number;
    maxOutputBytes: number;
    maxSourceBytes: number;
    network: boolean;
    sandbox: boolean;
  };
  languages: LanguageConfig[];
}

export interface DetectionInput {
  filename?: string;
  source?: string;
  explicitLanguage?: string;
}

export interface DetectionCandidate {
  language: LanguageId;
  confidence: number;
  reason: string;
}

export interface DetectionResult {
  language: LanguageId;
  confidence: number;
  reason: string;
  candidates: DetectionCandidate[];
}

export interface ToolchainProbe {
  binary: string;
  available: boolean;
  path?: string;
  version?: string;
  error?: string;
}

export interface CommandResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface Executor {
  which(binary: string): Promise<string | null>;
  run(argv: string[], options: RunOptions): Promise<CommandResult>;
}

export interface RunOptions {
  cwd: string;
  timeoutMs: number;
  maxOutputBytes: number;
  stdin?: string;
  /** Only trusted docker setup may request network. */
  network?: boolean;
}

export interface TranspileResult {
  ok: boolean;
  language: string;
  code: string;
  diagnostics: Diagnostic[];
  meta?: Record<string, unknown>;
}

export interface AdapterContext {
  cwd: string;
  platform: string;
  config: LanguageConfig;
  source: string;
  filename: string;
  /** Which executor is about to run the command; lets adapters pick platform-correct flags for containers. */
  executionTarget?: ExecutorKind;
  probeToolchain: () => Promise<Map<string, ToolchainProbe>>;
  fileExists: (relativePath: string) => Promise<boolean>;
}

export interface LanguageAdapter {
  readonly config: LanguageConfig;
  validate(source: string): ValidationResult;
  /** Optional project scaffolding (csproj, Project.toml, foundry.toml). */
  projectFiles?(context: AdapterContext): Promise<Record<string, string>>;
  /** Override a registry command when runtime conditions require it. */
  resolveCommand?(
    stage: StageName,
    context: AdapterContext,
  ): Promise<CommandSpec | null | undefined>;
  /** Local deterministic compiler used by transpilation-first languages. */
  transpile?(source: string): TranspileResult;
  /** Preferred filename for a generated program. */
  filename(kind: SampleKind): string;
  sample(kind: SampleKind): string;
}

export interface StageResult {
  stage: StageName | 'syntax' | 'lint' | 'prepare';
  status: StageStatus;
  executor: ExecutorKind;
  argv?: string[];
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  durationMs: number;
  diagnostics: Diagnostic[];
  note?: string;
}

export interface PipelineInput {
  language?: string;
  filename?: string;
  source?: string;
  stages?: Array<StageName | 'lint' | 'syntax' | 'prepare'>;
}

export interface PipelineOptions {
  workdir?: string;
  keepWorkdir?: boolean;
  timeoutMs?: number;
  maxOutputBytes?: number;
  maxSourceBytes?: number;
  mode?: 'auto' | 'local' | 'docker' | 'plan';
  allowNetwork?: boolean;
  executor?: Executor;
  config?: LanguagesConfig;
  now?: () => number;
}

export interface PipelineReport {
  ok: boolean;
  language: LanguageId;
  languageName: string;
  detection: DetectionResult;
  stages: StageResult[];
  diagnostics: Diagnostic[];
  workdir?: string;
  transpiled?: { language: string; code: string };
}
