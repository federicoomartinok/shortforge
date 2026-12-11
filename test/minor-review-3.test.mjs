// Review of #49, minor items: tmux buffers are judged like send-keys, and an
// editor opened on a protected file is a write, in this shell and in another terminal.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-minor3-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;

test('tmux buffers carrying a write of a protected file are refused', () => {
  for (const command of [
    "tmux set-buffer 'echo {} > work/a/approval.json'",
    "tmux setb 'rm work/a/approval.json'",
    "tmux set-buffer 'echo x >> memory/actions.log' ; tmux paste-buffer -t 1",
    "tmux set-buffer 'echo x > channel/policy.yaml'",
  ]) assert.equal(decision(command), 'block', command);
});

test('tmux buffers that only read are allowed', () => {
  for (const command of [
    "tmux set-buffer 'cat work/a/approval.json'",
    'tmux paste-buffer -t 1',
  ]) assert.equal(decision(command), 'allow', command);
});

test('editors on protected files are refused, directly and in another terminal', () => {
  for (const command of [
    'vim work/a/approval.json',
    'nano channel/policy.yaml',
    'code memory/actions.log',
    "tmux send-keys 'vim work/a/approval.json' Enter",
    "tmux new-window 'nano channel/policy.yaml'",
    "screen -dmS s sh -c 'vim work/a/approval.json'",
  ]) assert.equal(decision(command), 'block', command);
});

test('editors on other files are allowed', () => {
  for (const command of ['vim README.md', 'nano -w notes.txt', "tmux send-keys 'vim README.md' Enter"]) {
    assert.equal(decision(command), 'allow', command);
  }
});
