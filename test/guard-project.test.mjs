// The project the guard protects is not only the folder a command runs in: after
// a "cd" into a clone in the temporary folder, links into the real project must
// still count. Only the guard's decision is asked: no command here is ever run.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as installed from '../hooks/run.mjs';

const base = mkdtempSync(join(tmpdir(), 'sf-project-'));
// A stand-in for the system temporary folder, the real project next to it, and
// a clone of it inside, where the command runs.
const temp = join(base, 'temp');
const real = join(base, 'real');
const clone = join(temp, 'clone');
const names = ['TEMP', 'TMP', 'TMPDIR', 'CLAUDE_PROJECT_DIR'];
const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
for (const name of names) process.env[name] = temp;
delete process.env.CLAUDE_PROJECT_DIR;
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
for (const path of [[real, 'channel'], [real, 'src'], [real, 'build'], [clone, '.git'], [clone, 'src'], [clone, 'build'], [base, 'elsewhere']]) folder(...path);
writeFileSync(join(real, 'src', 'keep.js'), 'x');
// "junction" needs no special right on Windows; elsewhere it is a plain link.
const link = (target, ...path) => {
  folder(...path.slice(0, -1));
  symlinkSync(target, join(...path), 'junction');
};
link(join(real, 'src'), temp, 'part', 'src');
link(real, clone, 'inner', 'real');
link(join(clone, 'src'), temp, 'mine', 'src');
link(join(base, 'elsewhere'), temp, 'harmless', 'elsewhere');
link(real, base, 'alias');
// An installation of the guard of its own, as "shortforge init" leaves one.
cpSync(fileURLToPath(new URL('../hooks', import.meta.url)), join(real, 'hooks'), { recursive: true });
const copied = await import(pathToFileURL(join(real, 'hooks', 'run.mjs')).href);

const slashed = (...path) => join(...path).replaceAll('\\', '/');
const decide = (command, { guard = installed, tool = 'Bash', cwd = clone, from = 'claude' } = {}) => guard.evaluate(
  guard.toNeutral({ tool_name: tool, tool_input: { command }, cwd }, 'pre', from),
).decision;
const expect = (decision, commands, options) => {
  for (const command of commands) assert.equal(decide(command, options), decision, command);
};
// Written in full: with the clone inside it, "$TMPDIR" is refused outright.
const remove = (...path) => `rm -rf "${slashed(...path)}"`;
const INTO_REAL = [remove(temp, 'part'), remove(temp, 'part', 'src'), `rm -rf "${slashed(temp, 'part', 'src', 'keep.js')}"`, 'rm -rf inner'];

function named(value, run) {
  process.env.CLAUDE_PROJECT_DIR = value;
  try {
    run();
  } finally {
    delete process.env.CLAUDE_PROJECT_DIR;
  }
}

test('from a clone, links into the project of CLAUDE_PROJECT_DIR still count', () => {
  named(real, () => {
    expect('block', INTO_REAL);
    expect('block', [`Remove-Item -Recurse -Force ${slashed(temp, 'part')}`], { tool: 'PowerShell' });
  });
});

test('the folder the command runs in keeps its own protection', () => {
  named(real, () => {
    expect('block', [remove(temp, 'mine')]);
    expect('allow', [remove(temp, 'harmless'), 'rm -rf build']);
  });
});

test('a CLAUDE_PROJECT_DIR reached through a link is still an ordinary project', () => {
  named(join(base, 'alias'), () => {
    expect('block', [remove(temp, 'part')]);
    expect('allow', [`rm -rf "${slashed(base, 'alias', 'build')}"`], { cwd: real });
  });
});

test('where no variable names it, the project the guard is installed in counts (Codex)', () => {
  expect('block', INTO_REAL, { guard: copied, from: 'codex' });
  expect('allow', [remove(temp, 'harmless'), 'rm -rf build'], { guard: copied, from: 'codex' });
});
