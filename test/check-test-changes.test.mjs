// A PR that touches test/ needs a "Test changes" section in its description.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problems, testChangesSection, touchedTests } from '../scripts/check-test-changes.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-test-changes.mjs');

test('only paths under test/ count as tests', () => {
  assert.deepEqual(touchedTests(['test\\a.test.mjs', 'test/b.mjs', 'cli/test/c.mjs', 'docs/test/d.md', 'src.mjs']), ['test/a.test.mjs', 'test/b.mjs']);
});

test('no test touched: nothing is required', () => {
  assert.deepEqual(problems(['cli/index.mjs', 'README.md'], ''), []);
});

test('a test touched with no section, or an empty one, is flagged', () => {
  const files = ['cli/index.mjs', 'test/render.test.mjs'];
  assert.match(problems(files, '## What changes\n\nx').join(), /no "Test changes" section/);
  assert.match(problems(files, '## Test changes\n\n## Why\n\nx').join(), /section is empty/);
  assert.match(problems(files, '## Test changes\n\nTBD\n').join(), /section is empty/);
  assert.match(problems(files, '## Test changes\n\n<!-- what changed -->\n').join(), /section is empty/);
  assert.match(problems(files, 'Test changes are not mentioned here.').join(), /no "Test changes" section/);
});

test('a test touched with a described section passes, in English or Spanish', () => {
  const files = ['test/render.test.mjs'];
  assert.deepEqual(problems(files, '## What changes\n\nx\n\n## Test changes\n\nAdded a test for the minimum size.\n\n## How it was tested\n\ny'), []);
  assert.deepEqual(problems(files, '### Cambios en tests\r\n\r\nSe agregó un test.\r\n'), []);
  assert.deepEqual(problems(files, '## Test changes: \n- Edited `x` test: it asserted the wrong unit (see #1).'), []);
});

test('the section stops at the next heading', () => {
  assert.equal(testChangesSection('## Test changes\n\nA\nB\n\n## Why\n\nC'), 'A\nB');
  assert.equal(testChangesSection('## Why\n\nC'), null);
});

test('command line: exit codes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-testchanges-'));
  try {
    const files = join(dir, 'files.txt');
    const body = join(dir, 'body.md');
    const run = () => spawnSync(process.execPath, [script, '--files', files, '--body', body], { encoding: 'utf8' });
    writeFileSync(files, 'cli/a.mjs\ntest/a.test.mjs\n');
    writeFileSync(body, '## What changes\n\nx');
    const bad = run();
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /test-changes: this change touches tests/);
    writeFileSync(body, '## Test changes\n\nEdited test a: the old value was wrong.');
    assert.equal(run().status, 0);
    assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('eval cases count as tests; a placeholder, "None" or a multi-line comment is not an explanation', () => {
  assert.deepEqual(touchedTests(['evals/cases/x/case.json', 'evals/readme.md']), ['evals/cases/x/case.json', 'evals/readme.md']);
  const files = ['test/a.test.mjs'];
  for (const body of ['## Test changes\n\nNone\n', '## Test changes\n\n- none.\n', '## Test changes\n\nNinguno\n',
    '## Test changes\n\n<!-- Delete this section unless\nthe change touches test/.\n-->\n']) {
    assert.match(problems(files, body).join(), /section is empty/, body);
  }
});

test('command line: a renamed test is seen at its old path (git diff --no-renames)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-testchanges-git-'));
  try {
    const git = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    mkdirSync(join(dir, 'test'));
    writeFileSync(join(dir, 'test', 'a.test.mjs'), "import 'node:test';\n// a long enough body so git sees a rename\n".repeat(10));
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    const base = git('rev-parse', 'HEAD').stdout.trim();
    git('mv', 'test/a.test.mjs', 'a.mjs'); git('commit', '-q', '-am', 'move the test out of test/');
    const head = git('rev-parse', 'HEAD').stdout.trim();
    const body = join(dir, 'body.md');
    writeFileSync(body, '## What changes\n\nx');
    const run = spawnSync(process.execPath, [script, '--range', base, head, '--body', body], { encoding: 'utf8', cwd: dir });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /touches tests \(test\/a\.test\.mjs\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
