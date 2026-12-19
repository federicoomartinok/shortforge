// Guard gaps from the second review of the adapters, each in both directions.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctor } from '../cli/lib/doctor.mjs';
import { init } from '../cli/lib/init.mjs';
import { sync } from '../cli/lib/sync.mjs';
import { evaluate, toNeutral } from '../hooks/run.mjs';

const projects = [];
const project = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-guards-'));
  init(dir);
  projects.push(dir);
  return dir;
};
after(() => projects.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const root = project();
for (const folder of ['work/a/out', 'work/b/qa-input', 'work/empty', 'work/c', 'notes/work']) {
  mkdirSync(join(root, folder), { recursive: true });
}
writeFileSync(join(root, 'work/c/approval.json'), '{}');
writeFileSync(join(root, 'work/empty/script.json'), '{}');

// A payload that cannot be read counts as blocked, as the runner does.
const blocked = (tool, payload) => {
  try {
    return evaluate(toNeutral({ cwd: root, ...payload }, 'pre', tool)).decision === 'block';
  } catch {
    return true;
  }
};
const claude = (tool_name, tool_input) => blocked('claude', { tool_name, tool_input });
const shell = (command) => claude('Bash', { command });
const devin = (tool_name, tool_input) => blocked('devin', { tool_name, tool_input });
const cursorDelete = (path) => blocked('cursor', { hook_event_name: 'preToolUse', tool_name: 'Delete', tool_input: { path } });

const OUT = 'work/a/out/x';
const patch = (...headers) => `*** Begin Patch\n${headers.map((h) => `${h}\n+x\n`).join('')}*** End Patch\n`;

test('an indented patch header is checked like any other', () => {
  const first = '*** Update File: notes.md';
  for (const indent of ['  ', '\t', ' ']) {
    assert.equal(claude('apply_patch', { command: patch(first, `${indent}*** Update File: ${OUT}`) }), true, JSON.stringify(indent));
    assert.equal(claude('apply_patch', { command: patch(first, `${indent}*** Update File: other.md`) }), false);
  }
});

test('a patch tool needs readable patch text, a harmless path is not enough', () => {
  assert.equal(devin('apply_patch', { path: 'README.md', diff: `+++ b/${OUT}` }), true);
  assert.equal(devin('apply_patch', { path: 'README.md' }), true);
  assert.equal(devin('apply_patch', { path: 'README.md', patch: patch('*** Update File: README.md') }), false);
});

test('a path argument that is not text is blocked', () => {
  for (const value of [[OUT], { path: OUT }, 5]) {
    assert.equal(claude('Write', { file_path: value }), true, JSON.stringify(value));
    assert.equal(devin('edit', { path: 'README.md', target_file: value }), true, JSON.stringify(value));
  }
  assert.equal(claude('Write', { file_path: 'README.md', notebook_path: null }), false);
});

test('a folder that holds output or an approval cannot be deleted', () => {
  for (const path of ['work/a', 'work/b/', 'work/c', 'work', '.']) assert.equal(cursorDelete(path), true, path);
  for (const path of ['work/empty', 'work/empty/script.json', 'work/missing', 'notes', 'notes/work']) {
    assert.equal(cursorDelete(path), false, path);
  }
});

test('shell commands cannot remove or move those folders away', () => {
  for (const command of [
    'rm -rf work/a', 'rm -r work/b/', 'rm -rf ./work', 'rm -rf work/*', 'rm -rf *', 'cd . && sudo rm -rf "work/c"',
    'Remove-Item -Recurse -Force work\\a', 'rmdir /s /q work\\a', 'mv work/a /tmp/gone', 'find work -delete',
  ]) assert.equal(shell(command), true, command);
  for (const command of [
    'rm -rf work/empty', 'rm work/empty/script.json', 'rm -rf notes', 'mv work/empty/script.json work/a',
    'find work/a -name "*.json"', 'ls work/a', 'grep -r rm work', 'git commit -m "rm work"',
  ]) assert.equal(shell(command), false, command);
});

test('sync refuses a new tool when any hook file is not the current one', () => {
  for (const name of ['run.mjs', 'opencode.mjs', 'protect-files.mjs']) {
    const dir = project();
    sync(dir, ['cursor', 'opencode', 'devin', 'copilot']);
    appendFileSync(join(dir, 'hooks', name), '// another version\n');
    assert.throws(() => sync(dir, ['opencode']), new RegExp(name));
    sync(dir, ['claude']);
  }
  // Line endings alone do not make a file outdated.
  const dir = project();
  const file = join(dir, 'hooks', 'run.mjs');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n'));
  sync(dir, ['cursor']);
});

test('doctor calls older hooks outdated, and broken ones broken', () => {
  const hooks = (dir) => doctor(dir).find((r) => r.name === 'hooks');
  const dir = project();
  assert.equal(hooks(dir).level, 'ok');
  const runner = join(dir, 'hooks', 'run.mjs');
  // An older runner: blocks with the exit code alone.
  writeFileSync(runner, `let t = ''; for await (const c of process.stdin) t += c;
if (t.includes('ffplay')) { process.exitCode = 2; process.stderr.write('Playing audio or video is not allowed.'); }\n`);
  assert.equal(hooks(dir).level, 'warn');
  assert.match(hooks(dir).detail, /outdated/);
  writeFileSync(runner, '// blocks nothing\n');
  assert.equal(hooks(dir).level, 'fail');
});

test('the guard itself still answers through the command line', () => {
  const runner = fileURLToPath(new URL('../hooks/run.mjs', import.meta.url));
  const run = (command) => spawnSync(process.execPath, [runner, 'claude', 'pre'], {
    input: JSON.stringify({ cwd: root, tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8',
  }).stdout;
  assert.match(run('rm -rf work/a'), /"permissionDecision":"deny"/);
  assert.equal(run('rm -rf work/empty'), '');
});
