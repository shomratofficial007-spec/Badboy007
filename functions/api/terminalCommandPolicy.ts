/**
 * Server-side command policy for the phone terminal bridge.
 *
 * The rules live in the embedded terminal runtime's single shared module
 * (artifacts/mobile/nodejs-assets/nodejs-project/terminal-policy.js) so the
 * Worker and the phone Node runtime can never drift apart.
 */
import policy, {
  type TerminalCommandPolicyResult,
} from "../../artifacts/mobile/nodejs-assets/nodejs-project/terminal-policy.js";

export type { TerminalCommandPolicyResult };

export const MAX_TERMINAL_COMMAND_CHARS: number = policy.MAX_TERMINAL_COMMAND_CHARS;

export const TERMINAL_ALLOWED_COMMAND_PATTERN: RegExp = policy.ALLOWED_COMMAND_PATTERN;

export const TERMINAL_DENIED_COMMAND_PATTERN: RegExp = policy.DENIED_COMMAND_PATTERN;

export const findUnsafeShellSyntax: (command: string) => string | null =
  policy.findUnsafeShellSyntax;

export function evaluateTerminalCommandPolicy(command: string): TerminalCommandPolicyResult {
  return policy.evaluateTerminalCommandPolicy(command);
}

export class TerminalCommandPolicyError extends Error {
  constructor(reason: string) {
    super(`Command rejected by the terminal security policy: ${reason}`);
    this.name = "TerminalCommandPolicyError";
  }
}

export function assertTerminalCommandAllowed(command: string): void {
  const result = evaluateTerminalCommandPolicy(command);
  if (!result.allowed) {
    throw new TerminalCommandPolicyError(result.reason);
  }
}
