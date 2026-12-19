import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  evaluateTerminalCommandPolicy,
  findUnsafeShellSyntax,
  TERMINAL_ALLOWED_COMMAND_PATTERN,
  TERMINAL_DENIED_COMMAND_PATTERN,
} from './terminalCommandPolicy.ts';

const require = createRequire(import.meta.url);
const nodePolicy = require('../../artifacts/mobile/nodejs-assets/nodejs-project/terminal-policy.js') as {
  evaluateTerminalCommandPolicy: (command: string) => { allowed: boolean; reason?: string };
  findUnsafeShellSyntax: (command: string) => string | null;
  ALLOWED_COMMAND_PATTERN: RegExp;
  DENIED_COMMAND_PATTERN: RegExp;
};

const allowedCommands = [
  'echo hello',
  'echo hi',
  'npm test',
  'false',
  'ls -la',
  'cat package.json',
  'grep -n "token" src/file.ts',
  'find . -name "*.ts"',
  'git status',
  'git diff --stat',
  'git log --oneline -5',
  'git show HEAD:README.md',
  'npm run typecheck',
  'pnpm test',
  'yarn test',
  'node --version',
  'node scripts/check.js',
  'rg TODO src',
  'grep "a.*b" src/file.ts',
  'grep "https://" README.md',
  'grep -n "https://example.com" src/file.ts',
  'rg "https://" src',
  'grep "settings" src/settings.ts',
  'echo "open settings now"',
  'echo "Loading..."',
  'cat file..txt',
  'echo "rm -rf /"',
  "grep 'a;b' src/file.ts",
  'git show HEAD:src/app.ts',
  'git diff -- "src/file.ts"',
  'find . -name "*.ts"',
  'grep -e foo src/file.ts',
  'grep -e "https://example.com" src/file.ts',
  'grep -f patterns.txt src/file.ts',
  'grep -rf patterns.txt src/file.ts',
  'grep --regexp=foo src/file.ts',
  'rg -e foo src',
  'rg -f patterns.txt src',
  'grep -rn "needle" src',
  'grep -ne "needle" src/file.ts',
];

const rejectedCommands = [
  '',
  'rm -rf /',
  'echo hi; rm -rf /',
  'echo hi && curl https://example.com',
  'echo hi || whoami',
  'echo hi | sh',
  'echo hi > output.txt',
  'echo hi < input.txt',
  'echo $(whoami)',
  'echo `id`',
  'cat /etc/passwd',
  'cat ../secret.txt',
  'cat ~/.ssh/id_rsa',
  'cat /data/data/com.badboyai.assistant/files/x',
  'npm install evil-package',
  'npm publish',
  'npm exec -- rm -rf /',
  'pnpm dlx some-package',
  'npx some-package',
  'node -e "require(\'fs\')"',
  'node --eval 1+1',
  'git push origin main',
  'git config core.pager sh',
  'git diff --output=/tmp/x',
  'git diff --ext-diff',
  'find . -exec rm {} +',
  'find . -delete',
  'rg --pre sh pattern .',
  'sh -c id',
  'bash -c id',
  'settings get secure settings',
  '"rm" -rf .',
  'chmod 777 file',
  'curl http://127.0.0.1:3000',
  'python3 -c "print(1)"',
  'sleep 5',
  'cd /data',
  'cat \\/etc/passwd',
  'cat {/etc/passwd,}',
  'cat [/]etc/passwd',
  'cat *',
  'cat "foo$(id)"',
  'cat "foo`id`"',
  'cat "unterminated',
  'grep -f/etc/passwd package.json',
  'cat foo=~bar',
  'git',
  'git -x status',
  'git -c core.pager=sh status',
  'git -ccore.pager=sh status',
  'git status -cfoo=bar',
  'git status --exec-path=/data/bin',
  'git status --git-dir=foo',
  'git status --work-tree=foo',
  'git status --config-env=foo=bar',
  'git status --upload-pack=foo',
  'git status --receive-pack=foo',
  'git diff --output=out.txt',
  'git show HEAD:../../../etc/passwd',
  'grep "x\\ny" package.json',
  'echo hi\nrm -rf /',
  'node',
  'node foo.txt',
  'npm',
  'npm foo',
  'npm run',
  'npm run not/a/script',
  'rg --pre=sh pattern .',
  'rg --pre-glob=x pattern .',
  'grep pattern ../secret.txt',
  'grep pattern /etc/passwd',
  'grep -f ../secrets.txt package.json',
  'grep -f/etc/passwd package.json',
  'grep --file=/etc/passwd package.json',
  'grep --file=../x package.json',
  'rg pattern ../secret',
  'rg --files-from=/etc/passwd',
  'rg --files-from ../list.txt pattern',
  'rg --include-from=../x pattern',
  'cat ../../etc/passwd',
  'ls ~',
  'ls /tmp',
  // Pattern supplied via -e/--regexp/-f must not turn a following escaped
  // path operand into an unchecked "search pattern".
  'grep -e foo /etc/passwd',
  'grep -e foo ../secret.txt',
  'grep --regexp=foo /etc/passwd',
  'grep --regexp foo ../secret.txt',
  'grep -f list.txt /etc/passwd',
  'grep -f list.txt ../secret.txt',
  'grep --file list.txt /etc/passwd',
  'grep --file=list.txt ../secret.txt',
  'grep -rf list.txt /etc/passwd',
  'grep -efoo /etc/passwd',
  'rg -e foo /etc/passwd',
  'rg -e foo ../secret.txt',
  'rg -f list.txt /etc/passwd',
  'rg --files-from=list.txt /etc/passwd',
  'grep -e foo -- /etc/passwd',
];

test('terminal command policy allows safe read/test/dev commands in Worker and Node', () => {
  assert.match('echo', TERMINAL_ALLOWED_COMMAND_PATTERN);
  assert.match('rm', TERMINAL_DENIED_COMMAND_PATTERN);
  for (const command of allowedCommands) {
    const worker = evaluateTerminalCommandPolicy(command);
    const node = nodePolicy.evaluateTerminalCommandPolicy(command);
    assert.equal(worker.allowed, true, `worker should allow: ${command} (${JSON.stringify(worker)})`);
    assert.equal(node.allowed, true, `node should allow: ${command} (${JSON.stringify(node)})`);
  }
});

test('terminal command policy rejects shell escapes, writes, network, installs and unsafe paths in both layers', () => {
  for (const command of rejectedCommands) {
    const worker = evaluateTerminalCommandPolicy(command);
    const node = nodePolicy.evaluateTerminalCommandPolicy(command);
    assert.equal(worker.allowed, false, `worker should reject: ${command}`);
    assert.equal(node.allowed, false, `node should reject: ${command}`);
    assert.equal(worker.reason, node.reason, `reason parity for: ${command}`);
    if (!worker.allowed) assert.ok(worker.reason.length > 0, `reason required for: ${command}`);
  }
});

test('quote-aware shell syntax check matches between Worker and Node mirror', () => {
  assert.equal(findUnsafeShellSyntax('grep "a.*b" src/file.ts'), null);
  assert.equal(findUnsafeShellSyntax("grep 'a;b' src/file.ts"), null);
  assert.equal(findUnsafeShellSyntax('grep "a$(id)" file'), 'expansion');
  assert.equal(findUnsafeShellSyntax('echo hi; id'), 'metachar');
  assert.equal(findUnsafeShellSyntax('echo \\rm'), 'backslash');
  for (const command of [...allowedCommands, ...rejectedCommands]) {
    assert.equal(
      nodePolicy.findUnsafeShellSyntax(command),
      findUnsafeShellSyntax(command),
      `scanner parity for: ${command}`,
    );
  }
});

test('Node mirror regexes match Worker policy intent', () => {
  assert.equal(nodePolicy.ALLOWED_COMMAND_PATTERN.source, TERMINAL_ALLOWED_COMMAND_PATTERN.source);
  assert.equal(nodePolicy.DENIED_COMMAND_PATTERN.source, TERMINAL_DENIED_COMMAND_PATTERN.source);
});

test('policy returns a synchronous structured result, never a Promise rejection', () => {
  for (const command of ['echo hi', 'rm -rf /', 'settings get x', '']) {
    for (const result of [
      evaluateTerminalCommandPolicy(command),
      nodePolicy.evaluateTerminalCommandPolicy(command),
    ]) {
      assert.ok(!(result instanceof Promise), `result must not be a Promise for: ${command}`);
      assert.equal(typeof result.allowed, 'boolean');
      if (result.allowed === false) {
        assert.equal(typeof result.reason, 'string');
        assert.ok((result.reason ?? '').length > 0);
      }
    }
  }
});
