// The harness rules in docs/harness.md: owners, evidence on done, loop limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { checkWork } from '../cli/lib/check.mjs';
import { LIMITS, loadLimits, loadRoles } from '../cli/lib/source.mjs';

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
