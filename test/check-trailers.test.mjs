// Trailer values are assembled from fragments, so this file's own text never
// looks like a real AI co-author trailer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findAiTrailers } from '../scripts/check-trailers.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-trailers.mjs');
const key = (casing) => casing.replace('X', 'Co-Authored-By');
const ai = {
  'Claude name': 'Claude Opus <bot@example.com>',
  'Anthropic name': 'Anthropic Assistant <bot@example.com>',
  'Anthropic noreply address': ['Some Bot <noreply', '@', 'anthropic.com>'].join(''),
};
const casings = ['Co-Authored-By', 'co-authored-by', 'CO-AUTHORED-BY', 'Co-authored-by'];

for (const [label, value] of Object.entries(ai)) {
  for (const casing of casings) {
    test(`blocks a ${label} trailer written ${casing}`, () => {
      const message = `Fix render\n\nBody.\n\n${casing}: ${value}\n`;
      assert.deepEqual(findAiTrailers(message), [`${casing}: ${value}`]);
    });
  }
}

test('blocks a trailer whose value is in another casing', () => {
  assert.equal(findAiTrailers(`Fix\n\n${key('X')}: CLAUDE <bot@example.com>`).length, 1);
  assert.equal(findAiTrailers(`Fix\n\n${key('X')}: x <NoReply@Anthropic.COM>`).length, 1);
});

test('allows a human co-author', () => {
  assert.deepEqual(findAiTrailers(`Fix\n\n${key('X')}: Jane Roe <jane@example.com>\n`), []);
});

test("allows the project's own co-author trailer with a GitHub noreply address", () => {
  const address = ['1+someone', '@', 'users.noreply.github.com'].join('');
  assert.deepEqual(findAiTrailers(`Fix\n\nCo-authored-by: ShortForge <${address}>\n`), []);
});

test('allows a message that mentions Claude outside a trailer', () => {
  const message = 'Document how Claude reads AGENTS.md\n\nAnthropic models load CLAUDE.md first.\n';
  assert.deepEqual(findAiTrailers(message), []);
});

test('ignores comment lines git strips from the message', () => {
  assert.deepEqual(findAiTrailers(`Fix\n# ${key('X')}: Claude\n`), []);
});

function run(args, cwd) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

test('--message fails on an AI trailer and passes a clean message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-trailers-'));
  try {
    const bad = join(dir, 'bad.txt');
    const good = join(dir, 'good.txt');
    writeFileSync(bad, `Fix\n\n${key('X')}: ${ai['Claude name']}\n`);
    writeFileSync(good, `Fix\n\n${key('X')}: Jane Roe <jane@example.com>\n`);
    const blocked = run(['--message', bad], dir);
    assert.equal(blocked.status, 1);
    assert.match(blocked.output, /Claude Opus/);
    assert.equal(run(['--message', good], dir).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--range names the offending SHA and only checks base..head', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-trailers-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (message) => {
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=/dev/null',
      'commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q');
    const old = commit(`Old\n\n${key('X')}: ${ai['Anthropic name']}`);
    const clean = commit('Clean, mentions Claude in the body');
    const ok = run(['--range', old, clean], dir);
    assert.equal(ok.status, 0, ok.output);
    assert.match(ok.output, /1 commit\(s\) checked/);

    const bad = commit(`New\n\n${key('X')}: ${ai['Anthropic noreply address']}`);
    const blocked = run(['--range', clean, bad], dir);
    assert.equal(blocked.status, 1);
    assert.ok(blocked.output.includes(bad), blocked.output);
    assert.match(blocked.output, /anthropic\.com/);

    // Unknown base (new branch or rewritten history): head only.
    const zero = run(['--range', '0'.repeat(40), clean], dir);
    assert.equal(zero.status, 0, zero.output);
    assert.match(zero.output, /checking .* only/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('blocks other assistants by the names their tools write', () => {
  for (const value of [
    ['Copilot <1+Copilot', '@', 'users.noreply.github.com>'].join(''),
    ['Cursor Agent <cursoragent', '@', 'cursor.com>'].join(''),
    'Codex <bot@example.com>',
    'Gemini <bot@example.com>',
    'ChatGPT <bot@example.com>',
    'Claude-Sonnet-4 <bot@example.com>',
    'Claude <bot@example.com>',
  ]) {
    assert.equal(findAiTrailers(`Fix\n\n${key('X')}: ${value}`).length, 1, value);
  }
});

test('allows a human co-author whose first name is Claude', () => {
  assert.deepEqual(findAiTrailers(`Fix\n\n${key('X')}: Claude Dupont <claude@example.com>`), []);
});

test('blocks the Claude Code footer and allows other mentions of it', () => {
  const footer = ['🤖 Generated with [Claude', ' Code](https://claude.com/claude-code)'].join('');
  assert.deepEqual(findAiTrailers(`## What\nFix.\n\n${footer}\n`), [footer]);
  assert.deepEqual(findAiTrailers('Document Claude Code hooks\n'), []);
});

test('--label names a PR body in the report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-trailers-'));
  try {
    const body = join(dir, 'body.txt');
    writeFileSync(body, `Body\n\n${key('X')}: ${ai['Claude name']}\n`);
    const result = run(['--message', body, '--label', 'PR body'], dir);
    assert.equal(result.status, 1);
    assert.match(result.output, /PR body: Co-Authored-By/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
