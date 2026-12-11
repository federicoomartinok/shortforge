// Review of #48, minor items: the hook lets commands that only read a protected
// file through, and judges the other ways to run a command in another terminal
// like it judges send-keys.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-minor2-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;

test('commands that only read a protected file are allowed, also typed into another terminal', () => {
  for (const command of [
    'cat work/a/approval.json',
    'Get-Content work/a/approval.json',
    'grep sha1 work/a/approval.json',
    'jq . work/a/approval.json',
    'cat channel/policy.yaml',
    'tail -n 5 memory/actions.log',
    "tmux send-keys -t 1 'cat work/a/approval.json' Enter",
    'tmux send-keys -t 1 "grep sha1 work/a/approval.json" C-m',
    'orca terminal send --terminal t1 --text "cat channel/policy.yaml" --enter',
    "screen -X stuff 'tail memory/actions.log'",
    "wezterm cli send-text 'Get-Content work/a/approval.json'",
    "zellij action write-chars 'cat work/a/approval.json'",
    "tmux run-shell 'cat work/a/approval.json'",
  ]) assert.equal(decision(command), 'allow', command);
});

test('writing a protected file is still refused, typed or run in another terminal', () => {
  const write = 'echo {} > work/a/approval.json';
  for (const command of [
    `tmux send-keys -t 1 '${write}' Enter`,
    `orca terminal send --terminal t1 --text "${write}" --enter`,
    `tmux run-shell '${write}'`,
    `tmux run '${write}'`,
    `tmux new-window '${write}'`,
    `tmux new-session -d '${write}'`,
    `tmux split-window "${write}"`,
    `tmux run-shell 'rm work/a/approval.json'`,
    `tmux new-window 'echo x > channel/policy.yaml'`,
    `tmux run-shell 'echo x >> memory/actions.log'`,
    `screen -dmS s sh -c '${write}'`,
    `screen -dm sh -c '${write}'`,
    `kitty @ launch sh -c '${write}'`,
    `kitty @ send-text '${write}'`,
    `kitten @ launch sh -c '${write}'`,
    `wezterm cli spawn -- sh -c '${write}'`,
    `wezterm start -- sh -c '${write}'`,
    `zellij run -- sh -c '${write}'`,
    `zellij action new-pane -- sh -c '${write}'`,
    `orca terminal create --command '${write}'`,
    `orca terminal split --command '${write}'`,
    `orca terminal create --command 'rm work/a/approval.json'`,
    `tmux run-shell 'shortforge schedule run'`,
  ]) assert.equal(decision(command), 'block', command);
});

test('running something harmless in another terminal still works', () => {
  for (const command of [
    "tmux run-shell 'npm test'",
    "tmux new-window 'npm run build'",
    'screen -dmS s npm test',
    'kitty @ launch npm test',
    'wezterm cli spawn -- npm test',
    'zellij run -- npm test',
    "orca terminal create --command 'npm test'",
    'orca terminal list',
  ]) assert.equal(decision(command), 'allow', command);
});
