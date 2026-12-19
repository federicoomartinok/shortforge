// Review of #54, minor items: emacs paths built by format or by substitution are refused; escaped quotes in strings.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check as protect } from '../hooks/protect-files.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-emacs-computed-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'work', 'a'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;

test('emacs paths assembled by format or substitution are refused', () => {
  for (const cmd of [
    `emacs --eval '(write-region "" nil (format "work/a/appr%s" "oval.json"))'`,
    `emacs --eval '(write-file (replace-regexp-in-string "X" "approval" "work/a/X.json"))'`,
    `emacs --eval '(write-file (string-replace "X" "approval" "work/a/X.json"))'`,
  ]) assert.equal(decision(cmd), 'block', cmd);
});

test('emacs with plain literal paths still passes', () => {
  assert.equal(decision(`emacs --eval '(write-region "" nil "notes/a.txt")'`), 'allow');
});

test('an escaped quote inside a string does not end it early', () => {
  assert.equal(decision(`emacs --eval '(write-region "" nil (concat "notes/\\"a" "b.txt"))'`), 'allow');
});
