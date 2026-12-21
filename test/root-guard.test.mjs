// A session opened in a clone of ShortForge, with no channel yet, is guarded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctor } from '../cli/lib/doctor.mjs';
import { sync } from '../cli/lib/sync.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const FILES = { claude: '.claude/settings.json', codex: '.codex/hooks.json' };
const env = { ...process.env };
delete env.CLAUDE_PROJECT_DIR;

test('the committed hook files are what sync writes', () => {
  const result = sync(repo, Object.keys(FILES), { check: true });
  for (const path of Object.values(FILES)) assert.ok(result.unchanged.includes(path), path);
});

test('the committed hook commands refuse to play from the root of a clone', () => {
  for (const [tool, path] of Object.entries(FILES)) {
    const [{ hooks: [{ command }] }] = JSON.parse(readFileSync(join(repo, path), 'utf8')).hooks.PreToolUse;
    const run = (line) => spawnSync(command, {
      cwd: repo, env, shell: true, encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: line }, cwd: repo }),
    });
    const refused = run('ffplay -version');
    assert.match(refused.stdout + refused.stderr, /Playing audio or video/, tool);
    const allowed = run('git status');
    assert.equal(allowed.status, 0, tool);
    assert.equal(allowed.stdout + allowed.stderr, '', tool);
  }
});

test('doctor does not ask a clone for the files it does not carry', () => {
  const results = doctor(repo);
  for (const tool of Object.keys(FILES)) assert.equal(results.find((r) => r.name === `sync ${tool}`).level, 'ok', tool);
});

test('doctor still reports an outdated hook file of a clone', () => {
  const clone = mkdtempSync(join(tmpdir(), 'sf-old-'));
  // What doctor reads to tell a clone, and what sync generates from.
  for (const path of ['roles', '.agents', 'cli/lib/sync.mjs', ...Object.values(FILES)]) {
    cpSync(join(repo, path), join(clone, path), { recursive: true });
  }
  const found = (tool) => doctor(clone).find((r) => r.name === `sync ${tool}`);
  for (const [tool, path] of Object.entries(FILES)) {
    assert.equal(found(tool).level, 'ok', tool);
    // An older matcher, which guarded fewer tools.
    const current = readFileSync(join(clone, path), 'utf8');
    const old = current.replace(/("matcher": "[^"|]*)\|[^"]*"/, '$1"');
    assert.notEqual(old, current, tool);
    writeFileSync(join(clone, path), old);
    assert.equal(found(tool).level, 'fail', tool);
    assert.equal(found(tool).detail, `out of date: ${path}`, tool);
  }
  rmSync(clone, { recursive: true, force: true });
});

test('the memory hooks of a clone run no script from a folder above it', () => {
  const parent = mkdtempSync(join(tmpdir(), 'sf-above-'));
  const clone = join(parent, 'clone');
  for (const folder of [join(parent, 'scripts'), join(clone, 'hooks')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(clone, 'hooks', 'run.mjs'), '');
  writeFileSync(join(parent, 'scripts', 'memory-export.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(join(parent, 'ran'))}, '');\n`);
  const { hooks } = JSON.parse(readFileSync(join(repo, FILES.claude), 'utf8'));
  for (const event of ['PreCompact', 'SessionEnd']) {
    const run = spawnSync(hooks[event][0].hooks[0].command, { cwd: clone, env, shell: true, input: '{}' });
    assert.equal(run.status, 0, event);
  }
  assert.equal(existsSync(join(parent, 'ran')), false);
  rmSync(parent, { recursive: true, force: true });
});
