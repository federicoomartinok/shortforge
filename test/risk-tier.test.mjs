// The PR risk classifier against the committed .github/review-policy.yml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { classify, globToRegExp, loadPolicy, parseApiFiles, parseNameStatus, parsePolicy, SELF, summaryLine, tierOf } from '../scripts/risk-tier.mjs';

const policyText = readFileSync(new URL('../.github/review-policy.yml', import.meta.url), 'utf8');
const policy = loadPolicy(policyText);
const tier = (path, status = 'M') => tierOf({ status, path }, policy);

test('high: connectors, hooks, approval, credentials, publishing, CI and licences', () => {
  for (const path of [
    'providers/social/youtube.mjs', 'providers/social/store.mjs', 'cli/lib/connect.mjs', 'hooks/protect-files.mjs',
    'cli/lib/approve.mjs', 'cli/lib/check.mjs', 'cli/lib/schedule.mjs', 'cli/lib/external.mjs',
    'cli/lib/reply.mjs', '.github/workflows/ci.yml', 'LICENSE', 'THIRD_PARTY.md', '.privacy-allowlist.json',
    '.github/review-policy.yml', 'scripts/risk-tier.mjs', 'scripts/install-ci-ffmpeg.sh', 'package.json', 'package-lock.json', 'providers/redact.mjs',
    'cli/lib/comments.mjs', 'roles/reviewer.md', 'roles/orchestrator.md',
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
  for (const path of ['cli/lib/render.mjs', 'cli/lib/audit.mjs', 'AGENTS.md', 'CONTRIBUTING.md', 'engine/draw.mjs', 'docsx/a.md']) {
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
  assert.throws(() => loadPolicy('  - hooks/**\n'), /outside a list/);
  assert.throws(() => loadPolicy('default: urgent\n'), /default must be/);
  assert.throws(() => loadPolicy('medium: []\n'), /unknown key/);
});

test("the policy reads the same with the classifier's own parser as with a YAML library", () => {
  const own = parsePolicy(policyText);
  assert.deepEqual(own, parse(policyText));
  assert.ok(own.high.length > 10);
});

test('a PR that changes the classifier or its policy is high, whatever the policy says', () => {
  const lax = loadPolicy('low:\n  - "**"\n');
  assert.equal(classify([{ status: 'M', path: 'docs/a.md' }], lax).tier, 'low');
  for (const path of SELF) assert.equal(classify([{ status: 'M', path }], lax).tier, 'high', path);
});

test('non-ASCII paths: the API names them plainly, and git is asked not to quote them', () => {
  const files = parseApiFiles('modified\thooks/café.mjs\t\nrenamed\tdocs/b.md\tdocs/a.md\nremoved\ttest/x.test.mjs\t\nadded\ttest/y.test.mjs\t\n');
  assert.deepEqual(files, [
    { status: 'M', path: 'hooks/café.mjs' }, { status: 'D', path: 'docs/a.md' }, { status: 'A', path: 'docs/b.md' },
    { status: 'D', path: 'test/x.test.mjs' }, { status: 'A', path: 'test/y.test.mjs' },
  ]);
  assert.equal(tier('hooks/café.mjs'), 'high');
  assert.deepEqual(classify(files, policy).deciding, ['hooks/café.mjs']);
  assert.deepEqual(parseNameStatus('M\thooks/café.mjs\n'), [{ status: 'M', path: 'hooks/café.mjs' }]);
  assert.match(readFileSync(new URL('../scripts/risk-tier.mjs', import.meta.url), 'utf8'), /'core\.quotePath=false'/);
});

test('CI: only the risk-label job may write, and it runs nothing from the PR', () => {
  const ci = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  assert.deepEqual(ci.permissions, { contents: 'read' });
  for (const [name, job] of Object.entries(ci.jobs)) {
    const checkout = job.steps.find((s) => String(s.uses).startsWith('actions/checkout'));
    assert.equal(checkout.with?.['persist-credentials'], false, `${name}: persist-credentials`);
    if (name === 'risk-label') continue;
    assert.ok(!JSON.stringify(job.permissions ?? {}).includes('write'), `${name} must not write`);
  }
  const label = ci.jobs['risk-label'];
  assert.deepEqual(label.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.equal(label.steps[0].with.ref, '${{ github.event.pull_request.base.sha }}');
  const runs = label.steps.map((s) => s.run ?? '').join('\n');
  assert.doesNotMatch(runs, /npm|npx|yarn|pnpm/);
  assert.match(runs, /pulls\/\$PR_NUMBER\/files" --paginate/);
  assert.match(runs, /node scripts\/risk-tier\.mjs --files/);
  // The required checks keep their names.
  for (const name of ['tests', 'privacy-scan', 'sync-check', 'evals', 'render']) assert.equal(ci.jobs[name].name, name);
  // The classifier needs nothing that npm installs.
  const imports = [...readFileSync(new URL('../scripts/risk-tier.mjs', import.meta.url), 'utf8').matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.ok(imports.every((m) => m.startsWith('node:')), imports.join(', '));
});

test('high: what says how a change is reviewed and verified', () => {
  for (const path of ['REVIEW.md', '.claude/skills/verify/SKILL.md']) assert.equal(tier(path), 'high', path);
  // Another skill is not part of that.
  assert.equal(tier('.claude/skills/produce-video/SKILL.md'), 'medium');
});
