/**
 * Server-side command policy for the phone terminal bridge.
 *
 * The AI `terminal_run` tool only needs read-only inspection, test runs and
 * git read commands. Anything that writes/deletes files, opens the network,
 * escapes the terminal workspace or injects extra shell commands is rejected
 * before a job is queued (Worker) and again before the phone's embedded
 * Node.js server spawns a shell (defense in depth).
 */
export const MAX_TERMINAL_COMMAND_CHARS = 4000;

export const TERMINAL_ALLOWED_COMMAND_PATTERN =
  /^(?:printf|echo|true|false|pwd|ls|cat|head|tail|wc|grep|rg|find|stat|file|du|git|npm|pnpm|yarn|node|tsc|jest)(?=\s|$)/;

export const TERMINAL_DENIED_COMMAND_PATTERN =
  /(?:^|[\s;&|()<>`$\\])(?:rm|rmdir|dd|mkfs(?:\.[a-z0-9]+)?|mount|umount|reboot|shutdown|poweroff|halt|kill|killall|pkill|su|sudo|chmod|chown|chgrp|mv|cp|ln|touch|mkdir|mknod|tee|truncate|shred|base64|xxd|od|hexdump|curl|wget|nc|ncat|netcat|socat|ssh|scp|sftp|ftp|telnet|adb|fastboot|pm|am|cmd|svc|setprop|getprop|settings|logcat|dumpsys|input|monkey|termux-[a-z-]+|apt(?:-get)?|dpkg|pkg|pip[0-9]*|npx|env|printenv|xargs|chroot|insmod|rmmod|modprobe|sysctl|iptables|ifconfig|ping|nslookup|dig|traceroute|python[0-9.]*|perl|ruby|php|lua|bash|sh|zsh|dash|busybox|eval|exec|source)(?=$|[\s;&|()<>`$\\])/i;

/**
 * Quote-aware shell syntax check. Unquoted characters that can chain commands,
 * redirect, expand or glob are rejected; inside double quotes only `$` and
 * backticks expand; single quotes are literal. Backslashes are rejected
 * everywhere so quoting/escaping can never hide an unsafe token.
 */
export function findUnsafeShellSyntax(command: string): string | null {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const code = ch.charCodeAt(0);
    if ((code < 0x20 && ch !== "\t") || code === 0x7f) return "control";
    if (ch === "\\") return "backslash";
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "$" || ch === "`") return "expansion";
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if ("`;|&<>$(){}*?[]~".includes(ch)) return "metachar";
  }
  return quote ? "unterminated quote" : null;
}

const ALLOWED_COMMANDS = new Set([
  "printf",
  "echo",
  "true",
  "false",
  "pwd",
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "rg",
  "find",
  "stat",
  "file",
  "du",
  "git",
  "npm",
  "pnpm",
  "yarn",
  "node",
  "tsc",
  "jest",
]);

const GIT_READ_SUBCOMMANDS = new Set([
  "status",
  "diff",
  "log",
  "show",
  "rev-parse",
  "ls-files",
  "grep",
  "describe",
  "blame",
]);

const GIT_DENIED_ARGUMENTS = new Set([
  "--output",
  "--ext-diff",
  "--textconv",
  "--no-textconv",
  "--exec",
  "--upload-pack",
  "--receive-pack",
  "--config-env",
  "--exec-path",
  "--git-dir",
  "--work-tree",
  "-c",
]);

const PACKAGE_TEST_SUBCOMMANDS = new Set(["test", "run", "ls", "list", "--version", "-v"]);

const FIND_DENIED_FLAGS = new Set([
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
  "-delete",
  "-fprint",
  "-fprint0",
  "-fprintf",
  "-fls",
]);

const NODE_SCRIPT_PATTERN = /^[A-Za-z0-9_./-]+\.(?:c?js|mjs)$/;
const NPM_SCRIPT_NAME_PATTERN = /^[A-Za-z0-9:_-]+$/;

export class TerminalCommandPolicyError extends Error {
  constructor(reason: string) {
    super(`Command rejected by the terminal security policy: ${reason}`);
    this.name = "TerminalCommandPolicyError";
  }
}

function isUnsafePathToken(token: string): boolean {
  const value = token.replace(/['"]/g, "");
  if (!value) return false;
  if (value.startsWith("/") || value.startsWith("~")) return true;
  if (value.includes("..")) return true;
  if (/(^|[=:,])\//.test(value) || /(^|[=:,])~/.test(value)) return true;
  // Short/long options must not smuggle a path or home expansion.
  if (value.startsWith("-") && /[\\/~]/.test(value)) return true;
  return false;
}

function reject(reason: string): { allowed: false; reason: string } {
  return { allowed: false, reason };
}

export type TerminalCommandPolicyResult =
  | { allowed: true }
  | { allowed: false; reason: string };

export function evaluateTerminalCommandPolicy(command: string): TerminalCommandPolicyResult {
  if (typeof command !== "string") return reject("command is required");
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_TERMINAL_COMMAND_CHARS) {
    return reject("command length is out of range");
  }
  const unsafeSyntax = findUnsafeShellSyntax(trimmed);
  if (unsafeSyntax) {
    return reject(`shell chaining, redirection and expansion are not allowed (${unsafeSyntax})`);
  }
  if (TERMINAL_DENIED_COMMAND_PATTERN.test(trimmed)) {
    return reject("command contains a blocked binary");
  }
  if (!TERMINAL_ALLOWED_COMMAND_PATTERN.test(trimmed)) {
    return reject("command is not on the allowlist");
  }

  const tokens = trimmed.split(/\s+/);
  const executable = tokens[0];
  if (!ALLOWED_COMMANDS.has(executable)) {
    return reject("command is not on the allowlist");
  }

  for (const token of tokens.slice(1)) {
    if (isUnsafePathToken(token)) {
      return reject("paths must stay inside the terminal workspace");
    }
  }

  if (executable === "git") {
    const subcommand = tokens[1];
    if (!subcommand || subcommand.startsWith("-") || !GIT_READ_SUBCOMMANDS.has(subcommand)) {
      return reject("only read-only git subcommands are allowed");
    }
    const deniedGitArgument = tokens.slice(2).some((token) => {
      if (GIT_DENIED_ARGUMENTS.has(token)) return true;
      if (token.startsWith("-c") && !token.startsWith("--")) return true;
      return [...GIT_DENIED_ARGUMENTS].some(
        (flag) => flag.startsWith("--") && token.startsWith(`${flag}=`),
      );
    });
    if (deniedGitArgument) {
      return reject("git argument is not allowed");
    }
  }

  if (executable === "npm" || executable === "pnpm" || executable === "yarn") {
    const subcommand = tokens[1];
    if (!subcommand || !PACKAGE_TEST_SUBCOMMANDS.has(subcommand)) {
      return reject("only package test, run, list and version commands are allowed");
    }
    if (subcommand === "run") {
      const script = tokens[2];
      if (!script || !NPM_SCRIPT_NAME_PATTERN.test(script)) {
        return reject("package script name is invalid");
      }
    }
  }

  if (executable === "node") {
    const second = tokens[1];
    if (!second) return reject("node requires --version or a workspace script");
    const isVersion = second === "--version" || second === "-v";
    if (!isVersion && (second.startsWith("-") || !NODE_SCRIPT_PATTERN.test(second))) {
      return reject("node eval and inline code flags are not allowed");
    }
  }

  if (executable === "find") {
    if (tokens.slice(1).some((token) => FIND_DENIED_FLAGS.has(token))) {
      return reject("find may not execute commands or write files");
    }
  }

  if (executable === "rg") {
    if (
      tokens
        .slice(1)
        .some(
          (token) =>
            token === "--pre" ||
            token.startsWith("--pre=") ||
            token === "--pre-glob" ||
            token.startsWith("--pre-glob="),
        )
    ) {
      return reject("rg preprocessor commands are not allowed");
    }
  }

  return { allowed: true };
}

export function assertTerminalCommandAllowed(command: string): void {
  const result = evaluateTerminalCommandPolicy(command);
  if (!result.allowed) {
    throw new TerminalCommandPolicyError(result.reason);
  }
}
