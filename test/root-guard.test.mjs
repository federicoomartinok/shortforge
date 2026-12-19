// A session opened in a clone of ShortForge, with no channel yet, is guarded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
