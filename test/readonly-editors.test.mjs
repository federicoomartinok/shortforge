// Review of #50, minor items: read-only editor modes pass, the remaining editors that write are refused.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-ro-editors-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;
const FILES = ['work/a/approval.json', 'channel/policy.yaml', 'memory/actions.log'];

test('read-only editor modes on protected files are allowed', () => {
  for (const file of FILES) for (const command of [`view ${file}`, `rview ${file}`, `vim -R ${file}`, `nvim -R ${file}`, `vi -R ${file}`]) {
    assert.equal(decision(command), 'allow', command);
    assert.equal(decision(`tmux send-keys '${command}' Enter`), 'allow', command);
  }
});

test('editors that write on protected files are refused', () => {
  for (const file of FILES) for (const editor of ['vimdiff', 'emacsclient', 'sudoedit', 'cursor', 'windsurf', 'vim', 'vi']) {
    assert.equal(decision(`${editor} ${file}`), 'block', editor);
  }
  assert.equal(decision("tmux send-keys 'vimdiff work/a/approval.json x' Enter"), 'block');
});

test('the same editors on other files are allowed', () => {
  for (const command of ['vimdiff a.txt b.txt', 'emacsclient notes.md', 'cursor README.md', 'windsurf .', 'view README.md']) {
    assert.equal(decision(command), 'allow', command);
  }
});
