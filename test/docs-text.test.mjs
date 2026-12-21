// What the documents have to say. These run on CI's short path, for a change to
// documents only: nothing is installed there, so they import only Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = (...path) => readFileSync(join(repo, ...path), 'utf8').replace(/\r\n/g, '\n');

test('the README and the guide say how to approve the hooks in Codex', () => {
  for (const file of [['README.md'], ['README.es.md'], ['docs', 'getting-started.md']]) {
    assert.match(read(...file), /Codex[\s\S]{0,300}`\/hooks`/, file.join('/'));
  }
});

test('on a locked-down PowerShell the guide offers the .cmd files first', () => {
  const guide = read('docs', 'getting-started.md');
  const cmd = guide.indexOf('npm.cmd ci');
  const policy = guide.indexOf('Set-ExecutionPolicy -Scope CurrentUser RemoteSigned');
  assert.ok(cmd > 0 && policy > cmd, 'npm.cmd first, then the policy');
  assert.match(guide, /shortforge\.cmd/);
});

test('the step cap has one number: the config, not the instructions', () => {
  for (const file of ['.agents/skills/produce-video/SKILL.md', 'roles/orchestrator.md', 'docs/how-it-works.md']) {
    assert.doesNotMatch(read(file), /\b(four|4) (automatic )?steps\b/i, file);
  }
  assert.match(read('.agents/skills/produce-video/SKILL.md'), /`maxTurns`/);
});

test('docs/harness.md cites its sources and covers the seven rules', () => {
  const doc = read('docs', 'harness.md');
  assert.match(doc, /https:\/\/x\.com\/0xPontiuz\/status\/2129232013731176610/);
  assert.match(doc, /https:\/\/x\.com\/melissapan\/status\/2130469943196176856/);
  for (let rule = 1; rule <= 7; rule += 1) assert.match(doc, new RegExp(`^${rule}\\. \\*\\*`, 'm'), `rule ${rule}`);
});
