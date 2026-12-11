// Review of #51 (grave): a read-only editor that runs commands (-c, +cmd, --cmd, -s, -S, -es) can write, so it is judged as a normal editor.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-ro-cmds-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;
const FILES = ['work/a/approval.json', 'channel/policy.yaml'];
const READERS = ['view', 'rview', 'vim -R', 'vi -R', 'nvim -R', 'ex -R'];
const OPTIONS = ["-c 'wq!'", "-c'wq!'", "+'wq!'", '+wq!', "--cmd 'wq!'", '-s keys.vim', '-S script.vim', '-es', '-Rc wq!'];

test('read-only editors that run commands on protected files are refused', () => {
  for (const file of FILES) for (const reader of READERS) for (const option of OPTIONS) {
    const command = `${reader} ${option} ${file}`;
    assert.equal(decision(command), 'block', command);
    assert.equal(decision(`tmux send-keys "${command.replace(/"/g, '')}" Enter`), 'block', command);
  }
});

test('read-only editors without command options still pass', () => {
  for (const file of FILES) for (const command of [`view ${file}`, `vim -R ${file}`, `view + ${file}`]) {
    assert.equal(decision(command), 'allow', command);
  }
});

test('read-only editors with command options on other files are allowed', () => {
  assert.equal(decision("view -c 'set nu' README.md"), 'allow');
});
