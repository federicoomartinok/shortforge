// The PR risk classifier against the committed .github/review-policy.yml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify, globToRegExp, loadPolicy, parseNameStatus, summaryLine, tierOf } from '../scripts/risk-tier.mjs';

const policy = loadPolicy(readFileSync(new URL('../.github/review-policy.yml', import.meta.url), 'utf8'));
const tier = (path, status = 'M') => tierOf({ status, path }, policy);

test('high: connectors, hooks, approval, credentials, publishing, CI and licences', () => {
  for (const path of [
    'providers/social/youtube.mjs', 'providers/social/store.mjs', 'cli/lib/connect.mjs', 'hooks/protect-files.mjs',
    'cli/lib/approve.mjs', 'cli/lib/seal.mjs', 'cli/lib/check.mjs', 'cli/lib/schedule.mjs', 'cli/lib/external.mjs',
    'cli/lib/reply.mjs', '.github/workflows/ci.yml', 'LICENSE', 'THIRD_PARTY.md', '.privacy-allowlist.json',
    '.github/review-policy.yml', 'scripts/risk-tier.mjs',
  ]) assert.equal(tier(path), 'high', path);
  // A new file there is just as high.
  assert.equal(tier('hooks/new-guard.mjs', 'A'), 'high');
});

test('low: docs, diagram sources, and tests or evals only when new', () => {
  for (const path of ['docs/harness.md', 'docs/connectors/youtube.md', 'README.md', 'README.es.md', 'assets/diagrams/src/flow.mjs']) {
    assert.equal(tier(path), 'low', path);
  }
  assert.equal(tier('test/audit.test.mjs', 'A'), 'low');
  assert.equal(tier('evals/cases/rejects-x/case.json', 'A'), 'low');
  // Editing or deleting a guard can weaken it.
  assert.equal(tier('test/check.test.mjs', 'M'), 'medium');
  assert.equal(tier('evals/cases/rejects-x/case.json', 'D'), 'medium');
});

test('medium: everything else, including rules and roles', () => {
  for (const path of ['cli/lib/render.mjs', 'cli/lib/audit.mjs', 'AGENTS.md', 'CONTRIBUTING.md', 'roles/reviewer.md', 'engine/draw.mjs', 'package.json', 'docsx/a.md']) {
    assert.equal(tier(path), 'medium', path);
  }
});

test('a mixed PR takes its highest tier and names the files that decided it', () => {
  const files = [{ status: 'M', path: 'docs/support.md' }, { status: 'A', path: 'test/x.test.mjs' }, { status: 'M', path: 'cli/lib/render.mjs' }];
  assert.equal(classify(files, policy).tier, 'medium');
  const mixed = classify([...files, { status: 'M', path: 'hooks/lib.mjs' }], policy);
  assert.deepEqual([mixed.tier, mixed.deciding], ['high', ['hooks/lib.mjs']]);
  assert.equal(classify(files.slice(0, 2), policy).tier, 'low');
  assert.equal(classify([], policy).tier, 'low');
  assert.match(summaryLine(mixed), /^Risk: high \(4 file\(s\); high because of hooks\/lib\.mjs\)\. Advisory/);
});

test('git name-status: a rename removes the old path and adds the new one', () => {
  const files = parseNameStatus('M\tdocs/a.md\nR087\ttest/old.test.mjs\ttest/new.test.mjs\nA\tevals/cases/x/case.json\n');
  assert.deepEqual(files, [
    { status: 'M', path: 'docs/a.md' }, { status: 'D', path: 'test/old.test.mjs' },
    { status: 'A', path: 'test/new.test.mjs' }, { status: 'A', path: 'evals/cases/x/case.json' },
  ]);
  // Renaming a test away is not "new tests only".
  assert.equal(classify(files, policy).tier, 'medium');
});

test('globs and a bad policy', () => {
  assert.ok(globToRegExp('hooks/**').test('hooks/a/b.mjs'));
  assert.ok(!globToRegExp('hooks/*').test('hooks/a/b.mjs'));
  assert.ok(!globToRegExp('LICENSE').test('LICENSE.md'));
  assert.ok(!globToRegExp('cli/lib/check.mjs').test('cli/lib/checkXmjs'));
  assert.throws(() => loadPolicy('high: hooks/**\n'), /must be a list/);
  assert.throws(() => loadPolicy('default: urgent\n'), /default must be/);
  assert.throws(() => loadPolicy('medium: []\n'), /unknown key/);
});
