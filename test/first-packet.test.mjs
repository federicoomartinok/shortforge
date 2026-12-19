import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'sf-first-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('approval requires explicit platforms when neither a plan nor an idea names them', (t) => {
  const root = temp(t);
  const item = join(root, 'work', 'demo');
  mkdirSync(join(item, 'out'), { recursive: true });
  writeFileSync(join(item, 'out', 'video.mp4'), 'fixture');
  assert.throws(() => approve(root, 'demo', { by: 'tester' }), /--platforms/);
  assert.equal(existsSync(join(item, 'approval.json')), false);
});

test('init and sync accept a PowerShell tool list and still reject unknown tools', (t) => {
  const cwd = temp(t);
  const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  const setup = run('init', '--tool', 'claude codex gemini');
  assert.equal(setup.status, 0, setup.stderr);
  for (const path of ['.claude/settings.json', '.codex/hooks.json', '.gemini/settings.json']) assert.ok(existsSync(join(cwd, path)));
  assert.equal(run('sync', '--tool', 'claude', 'codex', 'gemini', '--check').status, 0);
  assert.match(run('sync', '--tool', 'claude', 'unknown').stderr, /unknown tool/);
  assert.match(run('sync', '--tool', 'claude unknown').stderr, /unknown tool/);
});
