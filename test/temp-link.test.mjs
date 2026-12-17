// The temporary folder can be spelled one way and resolve to another: a link, or
// a short 8.3 name on Windows.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, toNeutral } from '../hooks/run.mjs';

const base = mkdtempSync(join(tmpdir(), 'sf-templink-'));
const root = join(base, 'project');
const temp = join(base, 'temp');
const outside = join(base, 'outside');
for (const folder of [root, join(base, 'real', 'made'), join(outside, 'sub')]) mkdirSync(folder, { recursive: true });
writeFileSync(join(base, 'real', 'x.txt'), '');
writeFileSync(join(outside, 'sub', 'keep.txt'), '');
symlinkSync(join(base, 'real'), temp, 'junction');
// A link that sits inside the temporary folder but leads outside it.
symlinkSync(outside, join(base, 'real', 'escape'), 'junction');
const saved = Object.fromEntries(['TEMP', 'TMP', 'TMPDIR'].map((name) => [name, process.env[name]]));
for (const name of Object.keys(saved)) process.env[name] = temp;
after(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(temp, { force: true, recursive: true });
  rmSync(base, { recursive: true, force: true });
});

const decide = (command) => evaluate(toNeutral({ tool_name: 'Bash', tool_input: { command }, cwd: root }, 'pre', 'claude')).decision;

test('files under a temporary folder that resolves elsewhere can be deleted', () => {
  assert.equal(decide('rm "$TMPDIR/x.txt"'), 'allow');
  assert.equal(decide('rm -rf "$TMPDIR/made"'), 'allow');
});

test('the folder itself, and a way out of it, stay protected', () => {
  for (const command of ['rm -rf "$TMPDIR"', 'rm -rf "$TMPDIR/"', 'rm -rf "$TMPDIR/../project"']) assert.equal(decide(command), 'block', command);
});

test('a link inside the temporary folder that points outside it is protected', () => {
  for (const command of ['rm -rf "$TMPDIR/escape"', 'rm -rf "$TMPDIR/escape/sub"', 'rm "$TMPDIR/escape/sub/keep.txt"']) assert.equal(decide(command), 'block', command);
});
