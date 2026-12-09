// The harness rules in docs/harness.md: owners, evidence on done, loop limits.
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { checkWork } from '../cli/lib/check.mjs';
import { report } from '../cli/lib/metrics.mjs';
import { seal } from '../cli/lib/seal.mjs';
import { LIMITS, loadLimits, loadRoles } from '../cli/lib/source.mjs';
import { status } from '../cli/lib/status.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');

test('OWNERS.md names each role as the writer of its outputs, and only real writers', () => {
  const rows = new Map();
  for (const line of read('OWNERS.md').split('\n').filter((l) => l.startsWith('| `'))) {
    const [paths, writer] = line.split('|').slice(1, 3).map((c) => c.trim());
    for (const [, path] of paths.matchAll(/`([^`]+)`/g)) rows.set(path, writer);
  }
  const roles = loadRoles(root);
  const writers = new Set([...roles.map((r) => r.name), 'human', 'shortforge', 'any role']);
  for (const [path, writer] of rows) assert.ok(writers.has(writer), `${path}: unknown writer "${writer}"`);
  for (const role of roles) {
    for (const output of role.outputs) {
      assert.equal(rows.get(`work/<id>/${output}.json`), role.name, `${role.name} outputs ${output}`);
    }
  }
});

function errorsFor(state, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sf-harness-'));
  const item = join(dir, 'work', 'a');
  mkdirSync(item, { recursive: true });
  writeFileSync(join(item, 'state.json'), JSON.stringify({ id: 'a', owner: null, blocked: null, updatedAt: '2026-01-01T00:00:00Z', ...state }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(item, name), text);
  const { errors } = checkWork(dir);
  rmSync(dir, { recursive: true, force: true });
  return errors.join('\n');
}

test('check requires evidence for the current step, and accepts it when present', () => {
  const evidence = (step, kind = 'check', ref = 'shortforge check: 0 errors') => ({ step, kind, ref });
  // Blocks: missing, stale, a capture that is not there or leaves the folder.
  assert.match(errorsFor({ step: 'researched' }), /has no evidence: add "evidence"/);
  assert.match(errorsFor({ step: 'scripted', evidence: evidence('researched') }), /evidence is for step "researched"/);
  assert.match(errorsFor({ step: 'researched', evidence: evidence('researched', 'capture', 'log.txt') }), /"log.txt" not found/);
  assert.match(errorsFor({ step: 'researched', evidence: evidence('researched', 'capture', '../b/log.txt') }), /leaves the work folder/);
  assert.match(errorsFor({ step: 'researched', evidence: evidence('researched', 'guess') }), /evidence\/kind/);
  const capture = (ref, files) => errorsFor({ step: 'researched', evidence: evidence('researched', 'capture', ref) }, files);
  assert.match(capture('state.json'), /cannot be state.json/);
  assert.match(capture('out/sheet.jpg'), /folder git ignores/);
  assert.match(capture('qa-input/sheet.jpg'), /folder git ignores/);
  assert.match(capture('empty.txt', { 'empty.txt': '' }), /not a non-empty file/);
  assert.match(capture('.'), /leaves the work folder|not a non-empty file/);
  // Allows: no step done yet, a discarded item, and real evidence of each kind.
  assert.equal(errorsFor({ step: 'idea' }), '');
  assert.equal(errorsFor({ step: 'discarded' }), '');
  assert.equal(errorsFor({ step: 'researched', evidence: evidence('researched') }), '');
  assert.equal(errorsFor({ step: 'researched', evidence: evidence('researched', 'test', 'eval rejects-stale-evidence') }), '');
  assert.equal(errorsFor({ step: 'researched', evidence: evidence('researched', 'capture', 'log.txt') }, { 'log.txt': 'ok\n' }), '');
});

test('loop limits: defaults, the shipped configs agree, bad values fail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-limits-'));
  const config = (text) => writeFileSync(join(dir, 'shortforge.config.yaml'), text);
  assert.deepEqual(loadLimits(dir), LIMITS);
  config('limits:\n  maxTurns: 6\n');
  assert.deepEqual(loadLimits(dir), { ...LIMITS, maxTurns: 6 });
  config('limits:\n  maxTurns: 0\n');
  assert.throws(() => loadLimits(dir), /maxTurns must be a number above 0/);
  config('limits:\n  maxTurns: .inf\n');
  assert.throws(() => loadLimits(dir), /maxTurns must be a number above 0/);
  config('limits:\n  maxRetries: 0.5\n');
  assert.throws(() => loadLimits(dir), /maxRetries must be a whole number/);
  config('limits:\n  maxCostUsd: 0.5\n');
  assert.equal(loadLimits(dir).maxCostUsd, 0.5);
  for (const bad of ['limits: 10\n', 'limits: false\n', 'limits: [4]\n']) {
    config(bad);
    assert.throws(() => loadLimits(dir), /limits must be a mapping/, bad);
  }
  config('limits:\n  maxSteps: 4\n');
  assert.throws(() => loadLimits(dir), /unknown limit "maxSteps"/);
  rmSync(dir, { recursive: true, force: true });
  for (const file of ['templates/shortforge.config.yaml', 'shortforge.config.example.yaml']) {
    assert.deepEqual(parse(read(file)).limits, LIMITS, file);
  }
});

test('the step cap has one number: the config, not the instructions', () => {
  for (const file of ['.agents/skills/produce-video/SKILL.md', 'roles/orchestrator.md', 'docs/how-it-works.md']) {
    assert.doesNotMatch(read(file), /\b(four|4) (automatic )?steps\b/i, file);
  }
  assert.match(read('.agents/skills/produce-video/SKILL.md'), /`maxTurns`/);
});

test('docs/harness.md cites its sources and covers the seven rules', () => {
  const doc = read('docs/harness.md');
  assert.match(doc, /https:\/\/x\.com\/0xPontiuz\/status\/2129232013731176610/);
  assert.match(doc, /https:\/\/x\.com\/melissapan\/status\/2130469943196176856/);
  for (let rule = 1; rule <= 7; rule += 1) assert.match(doc, new RegExp(`^${rule}\\. \\*\\*`, 'm'), `rule ${rule}`);
});

test('outcome: only "success" is done, and a stopped run names its reason', () => {
  const evidence = { step: 'researched', kind: 'check', ref: 'shortforge check: 0 errors' };
  const run = (outcome, blocked) => errorsFor({ step: 'researched', evidence, outcome, blocked });
  assert.match(run('success', 'maxTurns reached'), /outcome "success" but blocked/);
  assert.match(run('budget', null), /outcome "budget" needs its reason/);
  assert.match(run('stall', null), /outcome "stall" needs its reason/);
  assert.equal(run('success', null), '');
  assert.equal(run('budget', 'maxCostUsd reached'), '');
  assert.equal(run('blocked', 'needs a licensed image'), '');
  assert.equal(errorsFor({ step: 'idea', rejected: [{ what: 'Open on the date', why: 'QA: topic unclear', evidence: 'qa-report check 1' }] }), '');
  assert.match(errorsFor({ step: 'idea', rejected: [{ what: 'x' }] }), /rejected\/0 must have required property 'why'/);
});

test('blind QA: a fail names the unit to redo, and a QA of another video backs no approval', () => {
  const env = { SHORTFORGE_HOME: mkdtempSync(join(tmpdir(), 'sf-key-')) };
  const video = Buffer.from('not really a video');
  const sha = createHash('sha256').update(video).digest('hex');
  const qa = (fields, check = {}) => JSON.stringify({
    id: 'a', video: 'out/video.mp4', verdict: 'pass', ...fields,
    checks: [{ question: 'Is all text inside the safe area?', answer: 'yes', evidence: 'Frame 1.', blocking: true, ...check }],
  });
  const run = (report, { approved } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'sf-qa-'));
    const item = join(dir, 'work', 'a');
    mkdirSync(join(item, 'out'), { recursive: true });
    writeFileSync(join(item, 'out', 'video.mp4'), video);
    writeFileSync(join(item, 'state.json'), JSON.stringify({ id: 'a', step: 'idea', owner: null, blocked: null, updatedAt: '2026-01-01T00:00:00Z' }));
    writeFileSync(join(item, 'qa-report.json'), report);
    if (approved) {
      const approval = { id: 'a', approvedBy: 'fixture', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4', videoSha256: approved === true ? sha : approved, platforms: ['youtube'] };
      writeFileSync(join(item, 'approval.json'), JSON.stringify(seal(approval, env)));
    }
    const { errors, notes } = checkWork(dir, { env });
    rmSync(dir, { recursive: true, force: true });
    return { errors: errors.filter((e) => e.includes('qa-report.json')).join('\n'), notes: notes.join('\n') };
  };
  const no = { answer: 'no' };
  assert.match(run(qa({ verdict: 'fail' }, no)).errors, /fails but names no unit/);
  assert.match(run(qa({ verdict: 'fail' }, { ...no, blocking: false })).errors, /verdict "fail" names no unit/);
  assert.equal(run(qa({ verdict: 'fail' }, { ...no, unit: 'text' })).errors, '');
  assert.match(run(qa({ videoSha256: '0'.repeat(64) }), { approved: true }).errors, /not about the approved video/);
  assert.match(run(qa({}), { approved: true }).errors, /not about the approved video/);
  assert.equal(run(qa({ videoSha256: sha }), { approved: true }).errors, '');
  // The QA is of the current render and the approval of an earlier one.
  assert.match(run(qa({ videoSha256: sha }), { approved: '0'.repeat(64) }).errors, /approve again/);
  assert.match(run(qa({ videoSha256: '0'.repeat(64) })).notes, /earlier render \(stale\)/);
  assert.doesNotMatch(run(qa({ videoSha256: sha })).notes, /stale/);
  rmSync(env.SHORTFORGE_HOME, { recursive: true, force: true });
});

test('status and the weekly report show how each run ended', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-endings-'));
  const save = (id, state) => {
    mkdirSync(join(dir, 'work', id), { recursive: true });
    writeFileSync(join(dir, 'work', id, 'state.json'), JSON.stringify({ id, owner: null, updatedAt: '2026-01-01T00:00:00Z', ...state }));
  };
  save('a', { step: 'scripted', outcome: 'budget', blocked: 'maxRetries reached', updatedAt: '2026-01-30T00:00:00Z' });
  save('b', { step: 'idea', blocked: null });
  save('c', { step: 'scripted', outcome: 'success', blocked: null }); // ended before the period
  assert.deepEqual(status(dir).map((i) => [i.id, i.outcome]), [['a', 'budget'], ['b', null], ['c', 'success']]);
  const text = readFileSync(report(dir, { until: '2026-01-31' }).path, 'utf8');
  assert.match(text, /## Run endings\n\n- a: budget at step "scripted"\. Reason: maxRetries reached\n\n/);
  assert.doesNotMatch(text, /- c: success/);
  rmSync(dir, { recursive: true, force: true });
});
