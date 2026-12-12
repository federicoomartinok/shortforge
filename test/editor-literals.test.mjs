// Review of #53, minor items: paths built from several literals, emacsclient -e.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-literals-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
mkdirSync(join(root, 'channel'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
writeFileSync(join(root, 'channel', 'policy.yaml'), 'a: 1\n');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;

test('a path joined from several strings is judged as a whole', () => {
  for (const cmd of [
    `vim -c "call writefile([], 'work/a/' . 'approval.json')" README.md`,
    `vim -c "call writefile([], 'channel/' .. 'policy.yaml')" README.md`,
    `vim -c "execute 'w work/a/' . 'approval.json'" README.md`,
    `vim -c "exe 'w ' . 'channel/' . 'policy.yaml'" README.md`,
    `emacs --eval '(write-region "" nil (concat "work/a/" "approval.json"))'`,
    `emacs --eval '(write-region "" nil (concat "channel/" "policy" ".yaml"))'`,
  ]) assert.equal(decision(cmd), 'block', cmd);
});

test('a path half literal, half computed is refused', () => {
  for (const cmd of [
    `vim -c "call writefile([], 'work/a/' . g:name)" README.md`,
    `vim -c "execute 'w ' . g:target" README.md`,
    `emacs --eval '(write-region "" nil (concat "work/a/" name))'`,
  ]) assert.equal(decision(cmd), 'block', cmd);
});

test('joined strings that name nothing protected pass', () => {
  assert.equal(decision(`vim -c "call writefile([], 'notes/' . 'a.txt')" README.md`), 'allow');
  assert.equal(decision(`vim -c "execute 'w ' . 'notes.txt'" README.md`), 'allow');
  assert.equal(decision(`emacs --eval '(write-region "" nil (concat "notes/" "a.txt"))'`), 'allow');
});

test('emacsclient -e and --eval judge what they evaluate', () => {
  for (const cmd of [
    `emacsclient -e '(write-region "" nil "work/a/approval.json")'`,
    `emacsclient --eval '(write-region "" nil "channel/policy.yaml")'`,
    `emacsclient -n -e '(write-region "" nil (concat "work/a/" "approval.json"))'`,
    `emacsclient -e '(delete-file "channel/policy.yaml")'`,
    `emacsclient -e '(shell-command "rm channel/policy.yaml")'`,
    `emacsclient -e '(write-region "" nil file)'`,
  ]) assert.equal(decision(cmd), 'block', cmd);
  assert.equal(decision(`emacsclient -e '(write-region "" nil "notes.txt")'`), 'allow');
});
