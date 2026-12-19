export type TerminalCommandPolicyResult =
  | { allowed: true; reason?: undefined }
  | { allowed: false; reason: string };

export const MAX_TERMINAL_COMMAND_CHARS: number;
export const ALLOWED_COMMAND_PATTERN: RegExp;
export const DENIED_COMMAND_PATTERN: RegExp;
export function findUnsafeShellSyntax(command: string): string | null;
export function evaluateTerminalCommandPolicy(command: string): TerminalCommandPolicyResult;

declare const policy: {
  MAX_TERMINAL_COMMAND_CHARS: number;
  ALLOWED_COMMAND_PATTERN: RegExp;
  DENIED_COMMAND_PATTERN: RegExp;
  findUnsafeShellSyntax: (command: string) => string | null;
  evaluateTerminalCommandPolicy: (command: string) => TerminalCommandPolicyResult;
};

export default policy;
