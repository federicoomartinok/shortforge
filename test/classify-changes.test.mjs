// CI's short path and its test parts: the classifier, the closed list of
// documents, the parts, and the conditions in the workflow.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { changedPaths, DOC_TESTS, DOCS, modeOf, NOT_DOCS } from '../scripts/classify-changes.mjs';
import { SECONDS, split, testFiles } from '../scripts/ci-tests.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(repo, path), 'utf8').replaceAll('\r\n', '\n');
const script = join(repo, 'scripts', 'classify-changes.mjs');
const temps = [];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

test('CI path: "light" only when every changed path is a listed document', () => {
  assert.equal(modeOf(['README.md']), 'light');
  assert.equal(modeOf(DOCS), 'light');
  assert.equal(modeOf([]), 'full');
  for (const path of [
    'cli/index.mjs', 'AGENTS.md', 'CLAUDE.md', 'OWNERS.md', 'REVIEW.md', 'roles/reviewer.md', 'memory/lessons.md', '.agents/skills/script/SKILL.md',
    '.claude/skills/verify/SKILL.md', 'templates/AGENTS.md', 'examples/demo-channel/channel/profile.md', 'evals/cases/x/case.json', 'docs/voice.md',
    'docs/support.md', 'docs/render-plan.md', 'docs/connectors/youtube.md', 'docs/new.md', 'readme.md', 'sub/README.md', 'README.md.mjs',
  ]) {
    assert.equal(modeOf([path]), 'full', path);
    assert.equal(modeOf(['README.md', path]), 'full', `mixed with ${path}`);
  }
});

test('CI path: a moved or deleted file counts under its old name and its new one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-classify-'));
  temps.push(dir);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'x');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  mkdirSync(join(dir, 'cli'));
  writeFileSync(join(dir, 'cli', 'a b.mjs'), 'export const a = 1;\n'.repeat(20));
  writeFileSync(join(dir, 'README.md'), 'one\n');
  const base = commit();
  writeFileSync(join(dir, 'README.md'), 'two\n');
  const documents = commit();
  assert.deepEqual(changedPaths(base, documents, dir), ['README.md']);
  renameSync(join(dir, 'cli', 'a b.mjs'), join(dir, 'SECURITY.md'));
  const moved = commit();
  assert.deepEqual(changedPaths(documents, moved, dir).sort(), ['SECURITY.md', 'cli/a b.mjs']);
  const run = (from, to) => spawnSync(process.execPath, [script, '--range', from, to], { cwd: dir, encoding: 'utf8' });
  assert.equal(run(base, documents).stdout.trim(), 'light');
  assert.equal(run(documents, moved).stdout.trim(), 'full');
  // A range git cannot read fails: it never says "light".
  const bad = run('0'.repeat(40), moved);
  assert.notEqual(bad.status, 0);
  assert.equal(bad.stdout, '');
});

test('CI path: every listed document exists', () => {
  assert.deepEqual(DOCS.filter((path) => !existsSync(join(repo, path))), []);
  assert.equal(new Set(DOCS).size, DOCS.length);
});

// A document on neither list runs everything and nobody notices: here it shows.
test('CI path: every tracked .md is a listed document or is left out with a reason', () => {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);
  assert.ok(tracked.includes('README.md') && tracked.includes('roles/reviewer.md'));
  const reasonFor = (path) => Object.keys(NOT_DOCS).find((name) => (name.endsWith('/') ? path.startsWith(name) : path === name));
  assert.deepEqual(tracked.filter((path) => !DOCS.includes(path) && !reasonFor(path)), [], 'add it to DOCS or, with its reason, to NOT_DOCS in scripts/classify-changes.mjs');
  for (const [name, reason] of Object.entries(NOT_DOCS)) {
    assert.ok(tracked.some((path) => (name.endsWith('/') ? path.startsWith(name) : path === name)), `${name} matches nothing`);
    assert.ok(reason.trim().length > 20, name);
  }
  // On one list only, and what is left out runs everything.
  for (const doc of DOCS) assert.equal(reasonFor(doc), undefined, doc);
  for (const path of tracked.filter(reasonFor)) assert.equal(modeOf([path]), 'full', path);
  for (const doc of DOCS) assert.match(doc, /\.md$/, doc);
});

// A test reads a document by writing its path as a string of its own:
// read('README.md'), read('docs', 'harness.md'), new URL('../docs/harness.md', ...),
// `${root}/README.md`. A name inside a longer string (a command, a message) does
// not count. The list below is for files that write such a string and never open
// it; a test that does read a listed document belongs in DOC_TESTS.
const ONLY_NAMES = {
  'README.md': ['check-test-changes', 'editor-ex-minors', 'guard-gaps', 'guards', 'hook-events', 'path-guard', 'risk-tier'],
  'README.es.md': ['risk-tier'],
  'CONTRIBUTING.md': ['risk-tier'],
  'docs/harness.md': ['risk-tier'],
};
// Tests also write a page of docs/ by its file name alone: read('docs', 'x.md').
const nameOf = (path) => (path.startsWith('docs/') && path.split('/').at(-1) !== 'README.md' ? path.split('/').at(-1) : path);
const opens = (text, name) => new RegExp(`(?:['"\`]|\\}/)(?:\\.{1,2}/)*(?:docs/(?:decisions/)?)?${name.replaceAll('.', '\\.')}['"\`]`).test(text);

test('CI path: a test that reads a listed document runs on the short path', () => {
  assert.deepEqual(DOC_TESTS.filter((path) => !existsSync(join(repo, path))), []);
  const unaccounted = [];
  const files = readdirSync(join(repo, 'test')).filter((name) => name.endsWith('.test.mjs') && name !== 'classify-changes.test.mjs' && !DOC_TESTS.includes(`test/${name}`));
  for (const file of files) {
    const text = read(`test/${file}`);
    for (const doc of DOCS) {
      if (opens(text, nameOf(doc)) && !ONLY_NAMES[doc]?.includes(file.replace('.test.mjs', ''))) unaccounted.push(`test/${file} names ${doc}`);
    }
  }
  assert.deepEqual(unaccounted, [], 'if the test opens the document, move that test into a DOC_TESTS file (or take the document off DOCS); if it only writes the name, add the file to ONLY_NAMES above');
  // The check sees the ways a test writes a path, and leaves commands alone.
  for (const text of ["read('docs', 'harness.md')", 'new URL("../docs/harness.md", import.meta.url)', "read('docs/harness.md')", '`${root}/docs/harness.md`']) assert.ok(opens(text, 'harness.md'), text);
  assert.ok(!opens("'cp harness.md notes'", 'harness.md'));
});

test('CI path: no part of the program names a listed document', () => {
  const found = [];
  for (const folder of ['.agents', '.claude', 'cli', 'engine', 'evals', 'examples', 'hooks', 'providers', 'roles', 'schemas', 'scripts', 'templates']) {
    for (const entry of readdirSync(join(repo, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:md|mjs|js|sh|json|yaml|toml)$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      // The classifier holds the list.
      if (file === script) continue;
      // Comments are for whoever reads the code.
      const text = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '');
      for (const doc of DOCS) {
        const inDocs = doc.startsWith('docs/');
        // An eval or a script could also open a document at the top of the repository.
        const opened = (folder === 'evals' || folder === 'scripts') && opens(text, nameOf(doc));
        if (opened || (inDocs && (text.includes(doc) || text.includes(`doc('${doc.slice('docs/'.length)}')`)))) found.push(`${file}: ${doc}`);
      }
    }
  }
  assert.deepEqual(found, []);
});

test('CI parts: every test file is in exactly one part, on both systems', () => {
  const files = testFiles();
  assert.ok(files.includes('test/classify-changes.test.mjs') && files.includes('test/fixtures/blind-qa.mjs'));
  // "node --test" leaves hidden folders alone, and the snapshot keeps scripts in them.
  assert.deepEqual(files.filter((file) => file.includes('/.')), []);
  for (const column of [0, 1]) for (const parts of [1, 2, 3, 4, 7]) {
    const out = split(files, parts, column);
    assert.equal(out.length, parts);
    assert.deepEqual(out.flat().sort(), files);
    // The longest first.
    for (const part of out) assert.deepEqual(part.map((file) => SECONDS[file]?.[column] ?? 0).filter(Boolean), part.map((file) => SECONDS[file]?.[column] ?? 0).filter(Boolean).sort((a, b) => b - a));
  }
  assert.deepEqual(Object.keys(SECONDS).filter((file) => !files.includes(file)), [], 'test-seconds.json names a file that is gone');
});

test('CI parts: a failing test fails the run', () => {
  const ci = read('scripts/ci-tests.mjs');
  assert.match(ci, /test:fail[\s\S]{0,120}process\.exitCode = 1/);
  const bad = spawnSync(process.execPath, [join(repo, 'scripts', 'ci-tests.mjs'), '3', '2'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});

test('CI: the heavy jobs skip only when the classifier succeeded and said "light"', () => {
  const { on, jobs } = parse(read('.github/workflows/ci.yml'));
  assert.ok('workflow_dispatch' in on && 'pull_request' in on);
  // A filtered workflow leaves required checks pending for ever.
  for (const trigger of Object.values(on)) assert.ok(!trigger?.paths && !trigger?.['paths-ignore']);
  const skipped = "needs.changes.result != 'success' || needs.changes.outputs.mode != 'light'";
  for (const name of ['tests-parts', 'tests-windows-parts']) assert.equal(jobs[name].if, `\${{ !cancelled() && (${skipped}) }}`, name);
  for (const name of ['evals', 'render']) assert.equal(jobs[name].if, `\${{ always() && (${skipped}) }}`, name);
  for (const name of ['privacy-scan', 'sync-check', 'changes']) assert.equal(jobs[name].if, undefined, name);
  for (const [name, parts] of [['tests', 'tests-parts'], ['tests-windows', 'tests-windows-parts']]) {
    const job = jobs[name];
    assert.equal(job.if, 'always()', name);
    assert.deepEqual(job.needs, ['changes', parts]);
    assert.equal(job.steps[1].env.RESULT, `\${{ needs.${parts}.result }}`);
    assert.equal(job.steps[1].run.trim(), 'if [ "$RESULT" = success ]; then exit 0; fi\ntest "$RESULT" = skipped\ntest "$CHANGES" = success\ntest "$MODE" = light');
  }
  // The classifier that decides is the base branch's.
  const classify = jobs.changes.steps.find((step) => step.id === 'classify').run;
  assert.match(classify, /git show "\$BASE:scripts\/classify-changes\.mjs"/);
  assert.doesNotMatch(classify, /node scripts\//);
});
