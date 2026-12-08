import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { init } from '../cli/lib/init.mjs';

const vault = fileURLToPath(new URL('../templates/memory-vault/', import.meta.url));
const scanner = fileURLToPath(new URL('../scripts/privacy-scan.mjs', import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), 'sf-vault-'));
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));

test('the vault template passes the privacy scan', () => {
  const repo = temp();
  cpSync(vault, repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A', '-f'], { cwd: repo });
  const result = spawnSync(process.execPath, [scanner, '--all', '--no-private'], { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  rmSync(repo, { recursive: true, force: true });
});

test('every wikilink resolves to exactly one note, and no note is isolated', () => {
  const notes = files(vault).filter((f) => f.endsWith('.md'));
  const names = notes.map((f) => basename(f, '.md'));
  const linked = new Set();
  for (const note of notes) {
    for (const [, target] of readFileSync(note, 'utf8').matchAll(/\[\[([^\]|#]+)/g)) {
      assert.equal(names.filter((n) => n === target).length, 1, `${basename(note)} -> [[${target}]]`);
      linked.add(target);
    }
  }
  assert.deepEqual(names.filter((n) => !linked.has(n)), []);
});

test('the Obsidian config is minimal: app.json only', () => {
  assert.deepEqual(readdirSync(join(vault, '.obsidian')), ['app.json']);
});

test('init: plain memory by default, vault only when asked', () => {
  const plain = temp();
  init(plain);
  assert.ok(existsSync(join(plain, 'memory', 'decisions.md')));
  assert.ok(!existsSync(join(plain, '.obsidian')) && !existsSync(join(plain, 'memory', 'index.md')));

  const obsidian = temp();
  init(obsidian, { memory: 'obsidian' });
  for (const path of ['.obsidian/app.json', 'memory/index.md', 'memory/decisions.md', 'memory/work-items/example-item.md']) {
    assert.ok(existsSync(join(obsidian, path)), path);
  }
  assert.throws(() => init(temp(), { memory: 'nope' }), /unknown memory/);
  rmSync(plain, { recursive: true, force: true });
  rmSync(obsidian, { recursive: true, force: true });
});
