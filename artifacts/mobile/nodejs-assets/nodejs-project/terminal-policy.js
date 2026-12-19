'use strict';

/**
 * Command policy for the phone terminal bridge.
 *
 * This file is the single source of truth enforced both by the Cloudflare
 * Worker (through functions/api/terminalCommandPolicy.ts) before a job is
 * queued and by the embedded Node.js terminal runtime before spawning a
 * shell (defense in depth). Keep policy rules here only, never in a second
 * copy.
 */
const MAX_TERMINAL_COMMAND_CHARS = 4000;

const ALLOWED_COMMAND_NAMES = [
  'printf', 'echo', 'true', 'false', 'pwd', 'ls', 'cat', 'head', 'tail', 'wc',
  'grep', 'rg', 'find', 'stat', 'file', 'du', 'git', 'npm', 'pnpm', 'yarn',
  'node', 'tsc', 'jest',
];
const ALLOWED_COMMANDS = new Set(ALLOWED_COMMAND_NAMES);
const ALLOWED_COMMAND_PATTERN = new RegExp(`^(?:${ALLOWED_COMMAND_NAMES.join('|')})$`);

const DENIED_COMMAND_PATTERN = /^(?:rm|rmdir|dd|mkfs(?:\.[a-z0-9]+)?|mount|umount|reboot|shutdown|poweroff|halt|kill|killall|pkill|su|sudo|chmod|chown|chgrp|mv|cp|ln|touch|mkdir|mknod|tee|truncate|shred|base64|xxd|od|hexdump|curl|wget|nc|ncat|netcat|socat|ssh|scp|sftp|ftp|telnet|adb|fastboot|pm|am|cmd|svc|setprop|getprop|settings|logcat|dumpsys|input|monkey|termux-[a-z-]+|apt(?:-get)?|dpkg|pkg|pip[0-9]*|npx|env|printenv|xargs|chroot|insmod|rmmod|modprobe|sysctl|iptables|ifconfig|ping|nslookup|dig|traceroute|python[0-9.]*|perl|ruby|php|lua|bash|sh|zsh|dash|busybox|eval|exec|source)$/i;

const GIT_READ_SUBCOMMANDS = new Set([
  'status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'grep', 'describe', 'blame',
]);

const GIT_DENIED_ARGUMENTS = new Set([
  '--output', '--ext-diff', '--textconv', '--no-textconv', '--exec', '--upload-pack',
  '--receive-pack', '--config-env', '--exec-path', '--git-dir', '--work-tree', '-c',
]);

const PACKAGE_TEST_SUBCOMMANDS = new Set(['test', 'run', 'ls', 'list', '--version', '-v']);

const FIND_DENIED_FLAGS = new Set([
  '-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls',
]);

const NODE_SCRIPT_PATTERN = /^[A-Za-z0-9_./-]+\.(?:c?js|mjs)$/;
const NPM_SCRIPT_NAME_PATTERN = /^[A-Za-z0-9:_-]+$/;

/**
 * Quote-aware shell syntax check. Unquoted characters that can chain commands,
 * redirect, expand or glob are rejected; inside double quotes only `$` and
 * backticks expand; single quotes are literal. Backslashes are rejected
 * everywhere so quoting/escaping can never hide an unsafe token.
 */
function findUnsafeShellSyntax(command) {
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const code = ch.charCodeAt(0);
    if ((code < 0x20 && ch !== '\t') || code === 0x7f) return 'control';
    if (ch === '\\') return 'backslash';
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === '$' || ch === '`') return 'expansion';
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if ('`;|&<>$(){}*?[]~'.includes(ch)) return 'metachar';
  }
  return quote ? 'unterminated quote' : null;
}

/**
 * Splits a syntactically validated command into shell words with quoting
 * removed, so program rules only inspect the executable and argument rules
 * inspect real argument values. Only call after findUnsafeShellSyntax clears
 * the command.
 */
function splitShellWords(command) {
  const words = [];
  let current = '';
  let quote = null;
  let hasToken = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      if (hasToken) {
        words.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) words.push(current);
  return words;
}

function isUnsafePathToken(value) {
  if (!value) return false;
  if (value.startsWith('/') || value.startsWith('~')) return true;
  // Reject '..' as a path segment (traversal), but allow dots inside a name
  // (for example `echo "Loading..."` or `file..txt`) — only a real '..'
  // segment can escape the workspace.
  if (value.split('/').some((segment) => segment === '..')) return true;
  if (/(^|[=:,])\//.test(value) || /(^|[=:,])~/.test(value)) return true;
  // Short/long options must not smuggle a path or home expansion.
  if (value.startsWith('-') && /[\\/~]/.test(value)) return true;
  return false;
}

function reject(reason) {
  return { allowed: false, reason };
}

function isDeniedGitArgument(token) {
  if (GIT_DENIED_ARGUMENTS.has(token)) return true;
  if (token.startsWith('-c') && !token.startsWith('--')) return true;
  return [...GIT_DENIED_ARGUMENTS].some(
    (flag) => flag.startsWith('--') && token.startsWith(`${flag}=`),
  );
}

/**
 * Synchronous structured policy check. Returns { allowed: true } or
 * { allowed: false, reason } — never a Promise and never throws for a
 * string input — so callers enforce the decision in-band (no unhandled
 * rejection can turn into an allow-by-default bypass).
 */
function evaluateTerminalCommandPolicy(command) {
  if (typeof command !== 'string') return reject('command is required');
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_TERMINAL_COMMAND_CHARS) {
    return reject('command length is out of range');
  }
  const unsafeSyntax = findUnsafeShellSyntax(trimmed);
  if (unsafeSyntax) {
    return reject(`shell chaining, redirection and expansion are not allowed (${unsafeSyntax})`);
  }

  const words = splitShellWords(trimmed);
  const executable = words[0] || '';
  if (DENIED_COMMAND_PATTERN.test(executable)) {
    return reject('command contains a blocked binary');
  }
  if (!ALLOWED_COMMAND_PATTERN.test(executable) || !ALLOWED_COMMANDS.has(executable)) {
    return reject('command is not on the allowlist');
  }

  const args = words.slice(1);

  // Collect every token that must stay inside the workspace. For grep/rg the
  // search pattern is not a path (it may legitimately contain "https://"), so
  // only file operands and path-taking options are checked. Every other
  // command checks every argument. Option tokens themselves are still scanned
  // so forms like `-f/etc/passwd` or `--file=../x` cannot skip validation.
  const pathCheckArgs = (() => {
    const PATH_TAKING_LONG = [
      '--file=',
      '--files-from=',
      '--include-from=',
      '--exclude-from=',
    ];
    const PATH_TAKING_NEXT = new Set([
      '-f',
      '--file',
      '--files-from',
      '--include-from',
      '--exclude-from',
    ]);
    const PATTERN_TAKING_NEXT = new Set(['-e', '--regexp']);
    const PATTERN_TAKING_LONG = ['--regexp='];
    // Options that read the search pattern(s) from a file. Once one of these
    // is present the pattern is already supplied, so every following
    // non-option token is a path operand and must be validated — otherwise
    // `grep -e foo /etc/passwd` or `grep -f list.txt ../secret` would treat
    // the escaped path as the search pattern and skip the workspace check.
    const PATTERN_SOURCE_LONG = ['--file=', '--files-from='];
    const PATTERN_SOURCE_NEXT = new Set(['-f', '--file', '--files-from']);

    if (executable !== 'grep' && executable !== 'rg') {
      return args;
    }

    const pathArgs = [];
    let patternSeen = false;
    for (let i = 0; i < args.length; i += 1) {
      const token = args[i];
      if (token === '--') {
        for (let j = i + 1; j < args.length; j += 1) {
          if (!patternSeen) {
            patternSeen = true;
            continue;
          }
          pathArgs.push(args[j]);
        }
        break;
      }
      if (token.startsWith('-')) {
        // Attached long-option values: --file=PATH, --files-from=PATH, …
        let attached = false;
        for (const prefix of PATH_TAKING_LONG) {
          if (token.startsWith(prefix)) {
            pathArgs.push(token.slice(prefix.length));
            if (PATTERN_SOURCE_LONG.some((source) => token.startsWith(source))) {
              patternSeen = true;
            }
            attached = true;
            break;
          }
        }
        if (attached) continue;
        for (const prefix of PATTERN_TAKING_LONG) {
          if (token.startsWith(prefix)) {
            patternSeen = true;
            attached = true;
            break;
          }
        }
        if (attached) continue;

        // Short options, including attached forms (-fPATH, -ePATTERN) and
        // clusters (-rf FILE). The first `e`/`f` in the cluster is the
        // pattern/regexp-file flag; anything after it is its attached value.
        if (/^-[A-Za-z]/.test(token)) {
          const cluster = token.slice(1);
          const patternFlagIndex = cluster.search(/[ef]/);
          if (patternFlagIndex !== -1) {
            const flag = cluster[patternFlagIndex];
            const rest = cluster.slice(patternFlagIndex + 1);
            if (flag === 'f') {
              if (rest) pathArgs.push(rest);
              else if (i + 1 < args.length) {
                pathArgs.push(args[i + 1]);
                i += 1;
              }
              patternSeen = true;
              continue;
            }
            // -e / -ePATTERN: the search pattern is now supplied.
            patternSeen = true;
            if (!rest && i + 1 < args.length) i += 1;
            continue;
          }
        }

        // Option token itself must not embed a path/home escape.
        if (isUnsafePathToken(token)) {
          pathArgs.push(token);
          continue;
        }

        // Separate value after a path-taking or pattern-taking flag.
        if (PATH_TAKING_NEXT.has(token) && i + 1 < args.length) {
          pathArgs.push(args[i + 1]);
          if (PATTERN_SOURCE_NEXT.has(token)) patternSeen = true;
          i += 1;
          continue;
        }
        if (PATTERN_TAKING_NEXT.has(token) && i + 1 < args.length) {
          patternSeen = true;
          i += 1;
          continue;
        }
        continue;
      }
      if (!patternSeen) {
        patternSeen = true;
        continue; // search pattern, not a path
      }
      pathArgs.push(token);
    }
    return pathArgs;
  })();

  for (const token of pathCheckArgs) {
    if (isUnsafePathToken(token)) {
      return reject('paths must stay inside the terminal workspace');
    }
  }

  if (executable === 'git') {
    const subcommand = args[0];
    if (!subcommand || subcommand.startsWith('-') || !GIT_READ_SUBCOMMANDS.has(subcommand)) {
      return reject('only read-only git subcommands are allowed');
    }
    if (args.slice(1).some(isDeniedGitArgument)) {
      return reject('git argument is not allowed');
    }
  }

  if (executable === 'npm' || executable === 'pnpm' || executable === 'yarn') {
    const subcommand = args[0];
    if (!subcommand || !PACKAGE_TEST_SUBCOMMANDS.has(subcommand)) {
      return reject('only package test, run, list and version commands are allowed');
    }
    if (subcommand === 'run') {
      const script = args[1];
      if (!script || !NPM_SCRIPT_NAME_PATTERN.test(script)) {
        return reject('package script name is invalid');
      }
    }
  }

  if (executable === 'node') {
    const second = args[0];
    if (!second) return reject('node requires --version or a workspace script');
    const isVersion = second === '--version' || second === '-v';
    if (!isVersion && (second.startsWith('-') || !NODE_SCRIPT_PATTERN.test(second))) {
      return reject('node eval and inline code flags are not allowed');
    }
  }

  if (executable === 'find') {
    if (args.some((token) => FIND_DENIED_FLAGS.has(token))) {
      return reject('find may not execute commands or write files');
    }
  }

  if (executable === 'rg') {
    if (
      args.some(
        (token) =>
          token === '--pre' ||
          token.startsWith('--pre=') ||
          token === '--pre-glob' ||
          token.startsWith('--pre-glob='),
      )
    ) {
      return reject('rg preprocessor commands are not allowed');
    }
  }

  return { allowed: true };
}

module.exports = {
  MAX_TERMINAL_COMMAND_CHARS,
  ALLOWED_COMMAND_PATTERN,
  DENIED_COMMAND_PATTERN,
  findUnsafeShellSyntax,
  evaluateTerminalCommandPolicy,
};
