// Two deletes that looked temporary and were not: a PowerShell started from Bash
// with an empty $TEMP, and a temporary folder with a link into the project.
// Only the guard's decision is asked: no command here is ever run.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, toNeutral } from '../hooks/run.mjs';

const base = mkdtempSync(join(tmpdir(), 'sf-deletes-'));
// A stand-in for the system temporary folder, with the project next to it.
const temp = join(base, 'temp');
const root = join(base, 'project');
const saved = Object.fromEntries(['TEMP', 'TMP', 'TMPDIR'].map((name) => [name, process.env[name]]));
for (const name of Object.keys(saved)) process.env[name] = temp;
after(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(base, { recursive: true, force: true });
});

const folder = (...path) => {
  mkdirSync(join(...path), { recursive: true });
  return join(...path);
};
for (const path of [[root, 'channel'], [root, 'src'], [temp, 'made'], [base, 'elsewhere']]) folder(...path);
writeFileSync(join(root, 'channel', 'profile.md'), 'x');
writeFileSync(join(root, 'src', 'keep.js'), 'x');
writeFileSync(join(temp, 'x.txt'), 'x');
// "junction" needs no special right on Windows; elsewhere it is a plain link.
const link = (target, ...path) => {
  folder(...path.slice(0, -1));
  symlinkSync(target, join(...path), 'junction');
};
link(root, temp, 'whole', 'deep', 'project');
link(join(root, 'src'), temp, 'part', 'src');
link(base, temp, 'above', 'base');
link(root, temp, 'linked', 'node_modules', 'the-project');
link(join(base, 'elsewhere'), temp, 'harmless', 'elsewhere');
link(root, base, 'outside', 'project');

const decide = (command, tool = 'Bash', cwd = root) => evaluate(toNeutral({ tool_name: tool, tool_input: { command }, cwd }, 'pre', 'claude')).decision;
const expect = (decision, commands, tool, cwd) => {
  for (const command of commands) assert.equal(decide(command, tool, cwd), decision, command);
};
const slashed = (...path) => join(...path).replaceAll('\\', '/');

test('from Bash, a variable without "env:" is empty to the PowerShell it starts', () => {
  expect('block', [
    "powershell -c 'Remove-Item -Recurse $TEMP/x.txt'", "pwsh -Command 'rm $TMP/x.txt'", "powershell -NoProfile 'Remove-Item -Recurse $TMPDIR/made'",
    'powershell -c "Remove-Item -Recurse \\$TEMP/made"', "powershell -c - <<'EOF'\nRemove-Item -Recurse $TEMP/made\nEOF",
    "echo 'Remove-Item -Recurse $TEMP/made' | powershell -c -", "timeout 5 powershell.exe -c 'Remove-Item ${TEMP}/x.txt'",
  ]);
  expect('allow', [
    "powershell -c 'Remove-Item $env:TEMP\\x.txt'", 'powershell -c "Remove-Item -Recurse $TEMP/made"', 'pwsh -c "rm -r $TEMP/made"', 'rm "$TMPDIR/x.txt"', "bash -c 'rm -rf $TMPDIR/made'", 'powershell -c "Remove-Item made-here.txt"; rm "$TEMP/x.txt"',
  ]);
});

test('a temporary folder with a link into the project is not deleted', () => {
  for (const name of ['whole', 'part', 'above', 'linked']) {
    expect('block', [`rm -rf "$TMPDIR/${name}"`, `rm -rf "${slashed(temp, name)}"`]);
    expect('block', [`Remove-Item -Recurse -Force $env:TEMP\\${name}`], 'PowerShell');
  }
  // From a folder inside the project, and for a folder outside the temporary one.
  expect('block', ['rm -rf "$TMPDIR/part"'], 'Bash', join(root, 'channel'));
  expect('block', [`rm -rf "${slashed(base, 'outside')}"`]);
});

test('naming the link, what is in it, or a folder that holds it is refused too', () => {
  for (const [path, tool] of [['part/*', 'PowerShell'], ['part/src', 'PowerShell'], ['part/src', 'Bash'], ['part/src/keep.js', 'Bash'], ['part/s*', 'Bash'], ['whole/deep/project/src', 'Bash']]) {
    const command = tool === 'Bash' ? `rm -rf "${slashed(temp)}/${path}"` : `Remove-Item -Recurse -Force "${slashed(temp)}/${path}"`;
    assert.equal(decide(command, tool), 'block', command);
  }
});

test('a link to a folder that in turn links into the project is refused', () => {
  link(root, base, 'second', 'project');
  link(join(base, 'second'), temp, 'chain', 'second');
  expect('block', ['rm -rf "$TMPDIR/chain"', `rm -rf "${slashed(temp, 'chain')}"`]);
});

test('a project reached through a link is still an ordinary project', () => {
  folder(root, 'build');
  symlinkSync(root, join(base, 'alias'), 'junction');
  expect('allow', ['rm -rf build', `rm -rf "${slashed(base, 'alias', 'build')}"`], 'Bash', join(base, 'alias'));
});

test('a "work" folder at home does not make everything under home the project', () => {
  const names = ['HOME', 'USERPROFILE'];
  const before = names.map((name) => [name, process.env[name]]);
  for (const name of names) process.env[name] = base;
  try {
    folder(base, 'work');
    const bare = folder(base, 'bare', 'sub');
    link(bare, temp, 'to-bare', 'sub');
    expect('block', ['rm -rf "$TMPDIR/to-bare"'], 'Bash', bare);
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(join(base, 'work'), { recursive: true, force: true });
  }
});

test('a link that leads elsewhere, or a folder with none, can still be deleted', () => {
  expect('allow', ['rm -rf "$TMPDIR/harmless"', 'rm -rf "$TMPDIR/made"', `rm -rf "${slashed(temp, 'made')}"`]);
  expect('allow', ['Remove-Item -Recurse -Force $env:TEMP\\harmless'], 'PowerShell');
});
