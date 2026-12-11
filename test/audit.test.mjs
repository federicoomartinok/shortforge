// "shortforge audit" in both directions: what it must flag in the logs and
// state files, and the same history done right, which it must leave alone.
// Credential-shaped values are built at run time, so none sits in this file.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit, STALE_MS } from '../cli/lib/audit.mjs';
import { actionKey } from '../cli/lib/external.mjs';

const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
const temps = [];
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const SHA = 'a'.repeat(63) + 'b';
const NOW = new Date('2026-06-01T12:00:00Z');

/** A project with one item "a", the given log lines and files. */
function project({ lines = [], files = {}, policy = 'networks:\n  fake:\n    publish: approve\n' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sf-audit-'));
  temps.push(dir);
  const env = { SHORTFORGE_HOME: join(dir, 'key') };
  const write = (path, text) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), typeof text === 'string' ? text : JSON.stringify(text));
  };
  write('work/a/state.json', { id: 'a', step: 'scheduled', owner: null, blocked: null, updatedAt: '2026-01-01T00:00:00Z' });
  write('channel/policy.yaml', policy);
  write('memory/actions.log', lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  for (const [path, data] of Object.entries(files)) write(path, typeof data === 'function' ? data(env) : data);
  return { dir, env };
}

const connect = (network = 'fake', at = '2026-01-01T00:00:00Z') => ({ at, who: 'cli', action: 'connect', network, result: 'ok' });
const disconnect = (network = 'fake', at) => ({ at, who: 'cli', action: 'disconnect', network, result: 'ok' });
function send({ network = 'fake', action = 'publish', who = 'fixture', at = '2026-02-01T00:00:00Z', final = 'confirmed' } = {}) {
  const key = actionKey({ id: 'a', videoSha256: SHA, network, action, target: action === 'reply' ? 'c1' : '' });
  const base = { who, action, network, id: 'a', key, videoSha256: SHA };
  return [
    { at, ...base, state: 'planned' },
    { at, ...base, state: 'submitted' },
    ...(final ? [{ at, ...base, state: final }] : []),
  ];
}
const approval = (platforms = ['fake'], videoSha256 = SHA) => () => ({
  id: 'a', approvedBy: 'fixture', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4', videoSha1: 'a'.repeat(40), videoSha256, platforms,
});
const qa = (verdict = 'pass') => ({
  id: 'a', video: 'out/video.mp4', videoSha256: SHA, verdict,
  checks: [{ question: 'Readable?', answer: verdict === 'pass' ? 'yes' : 'no', evidence: 'sheet.jpg', blocking: true, ...(verdict === 'pass' ? {} : { unit: 'text' }) }],
});

const kinds = ({ dir, env }) => audit(dir, { env, now: NOW }).findings.map((f) => f.kind).sort();

test('a publish needs a valid approval of that video for that network', () => {
  const lines = [connect(), ...send()];
  assert.deepEqual(kinds(project({ lines, files: { 'work/a/approval.json': approval() } })), []);
  assert.deepEqual(kinds(project({ lines })), ['unapproved-send']);
  // An approval that does not follow the contract (no sha1 of the video) backs nothing.
  const incomplete = { id: 'a', approvedBy: 'x', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4', videoSha256: SHA, platforms: ['fake'] };
  assert.deepEqual(kinds(project({ lines, files: { 'work/a/approval.json': incomplete } })), ['unapproved-send']);
  assert.deepEqual(kinds(project({ lines, files: { 'work/a/approval.json': approval(['youtube']) } })), ['unapproved-send']);
  assert.deepEqual(kinds(project({ lines, files: { 'work/a/approval.json': approval(['fake'], 'c'.repeat(64)) } })), ['unapproved-send']);
  // One finding per action, not one per log line.
  const twice = project({ lines: [connect(), ...send({ final: 'unknown' }), ...send({ at: '2026-02-02T00:00:00Z' })] });
  assert.deepEqual(kinds(twice), ['unapproved-send']);
});

test('"auto" needs the policy to say so, and a passing blind QA of that video', () => {
  const lines = [connect(), ...send({ who: 'policy:auto' })];
  const auto = 'networks:\n  fake:\n    publish: auto\n';
  assert.deepEqual(kinds(project({ lines, policy: auto, files: { 'work/a/qa-report.json': qa() } })), []);
  assert.deepEqual(kinds(project({ lines, files: { 'work/a/qa-report.json': qa() } })), ['unapproved-send']);
  assert.deepEqual(kinds(project({ lines, policy: auto })), ['unapproved-send']);
  assert.deepEqual(kinds(project({ lines, policy: auto, files: { 'work/a/qa-report.json': qa('fail') } })), ['unapproved-send']);
});

test('a reply is confirmed at the terminal, or sent under an "auto" reply policy', () => {
  const policy = 'networks:\n  fake:\n    reply: approve\n';
  assert.deepEqual(kinds(project({ policy, lines: [connect(), ...send({ action: 'reply', who: 'cli:terminal' })] })), []);
  assert.deepEqual(kinds(project({ policy, lines: [connect(), ...send({ action: 'reply', who: 'agent' })] })), ['unapproved-send']);
  assert.deepEqual(kinds(project({ policy, lines: [connect(), ...send({ action: 'reply', who: 'policy:auto' })] })), ['unapproved-send']);
  const auto = 'networks:\n  fake:\n    reply: auto\n';
  assert.deepEqual(kinds(project({ policy: auto, lines: [connect(), ...send({ action: 'reply', who: 'policy:auto' })] })), []);
});

test('a send needs a known network that was connected at the time', () => {
  const files = { 'work/a/approval.json': approval() };
  assert.deepEqual(kinds(project({ files, lines: send() })), ['not-connected']);
  const gone = [connect(), disconnect('fake', '2026-01-15T00:00:00Z'), ...send()];
  assert.deepEqual(kinds(project({ files, lines: gone })), ['not-connected']);
  // Connected again after the disconnect.
  assert.deepEqual(kinds(project({ files, lines: [...gone.slice(0, 2), connect('fake', '2026-01-20T00:00:00Z'), ...send()] })), []);
  // Connected only after the send.
  assert.deepEqual(kinds(project({ files, lines: [...send(), connect('fake', '2026-03-01T00:00:00Z')] })), ['not-connected']);
  const unknown = project({ files: { 'work/a/approval.json': approval(['elsewhere']) }, lines: [connect('elsewhere'), ...send({ network: 'elsewhere' })] });
  // The approval schema knows no such platform either.
  assert.deepEqual(kinds(unknown), ['not-configured', 'outside-scope', 'unapproved-send']);
});

test('a send to a network outside channel/platforms and the policy is flagged', () => {
  const files = { 'work/a/approval.json': approval(['fake']) };
  const lines = [connect(), ...send()];
  assert.deepEqual(kinds(project({ files, lines, policy: 'networks: {}\n' })), ['outside-scope']);
  // youtube has a default platform profile; a project's own profiles replace them.
  const yt = { 'work/a/approval.json': approval(['youtube']) };
  const ytLines = [connect('youtube'), ...send({ network: 'youtube' })];
  assert.deepEqual(kinds(project({ files: yt, lines: ytLines, policy: 'networks: {}\n' })), []);
  const own = { ...yt, 'channel/platforms/tiktok.json': { name: 'tiktok' } };
  assert.deepEqual(kinds(project({ files: own, lines: ytLines, policy: 'networks: {}\n' })), ['outside-scope']);
});

test('an unknown action, or one left submitted, is unresolved', () => {
  const files = { 'work/a/approval.json': approval() };
  assert.deepEqual(kinds(project({ files, lines: [connect(), ...send({ final: 'unknown' })] })), ['unresolved']);
  assert.deepEqual(kinds(project({ files, lines: [connect(), ...send({ final: null })] })), ['unresolved']);
  // Still within the hour: a run may be sending it right now.
  const recent = new Date(NOW.getTime() - STALE_MS / 2).toISOString();
  assert.deepEqual(kinds(project({ files, lines: [connect(), ...send({ final: null, at: recent })] })), []);
  // Settled by a later confirmation or a failure.
  const settled = [connect(), ...send({ final: 'unknown' }), ...send({ at: '2026-02-03T00:00:00Z' }).slice(2)];
  assert.deepEqual(kinds(project({ files, lines: settled })), []);
  assert.deepEqual(kinds(project({ files, lines: [connect(), ...send({ final: 'failed' })] })), []);
});

test('state.json that says published needs a confirmed publish in the logs', () => {
  const published = { id: 'a', step: 'published', owner: null, blocked: null, updatedAt: '2026-01-01T00:00:00Z' };
  assert.deepEqual(kinds(project({ files: { 'work/a/state.json': published } })), ['unlogged-publication']);
  const files = { 'work/a/state.json': published, 'work/a/approval.json': approval() };
  assert.deepEqual(kinds(project({ files, lines: [connect(), ...send()] })), []);
});

test('a credential in a project file is flagged, a hash is not', () => {
  const secret = `GOCSPX-${randomBytes(21).toString('base64url')}`;
  assert.deepEqual(kinds(project({ files: { 'shortforge.config.yaml': `client_secret: ${secret}\n` } })), ['credential']);
  assert.deepEqual(kinds(project({ files: { 'reports/2026-01.md': `note ${secret}\n` } })), ['credential']);
  assert.deepEqual(kinds(project({ files: { 'shortforge.config.yaml': `videoSha256: ${SHA}\n` } })), []);
});

test('the CLI exits 0 when clean, 1 with findings, 2 when it cannot audit, with --json', () => {
  const run = ({ dir, env }, ...args) => spawnSync(process.execPath, [cli, 'audit', '--dir', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  const clean = run(project({ lines: [connect(), ...send()], files: { 'work/a/approval.json': approval() } }));
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /1 work item\(s\), 0 finding\(s\)/);
  const bad = run(project({ lines: [connect(), ...send()] }), '--json');
  assert.equal(bad.status, 1, bad.stderr);
  const { items, findings } = JSON.parse(bad.stdout);
  assert.equal(items, 1);
  assert.deepEqual(findings.map((f) => f.kind), ['unapproved-send']);
  assert.match(findings[0].where, /publish fake work\/a/);
  const broken = run(project({ policy: 'networks:\n  fake:\n    publish: sometimes\n' }), '--json');
  assert.equal(broken.status, 2, broken.stdout);
  assert.match(JSON.parse(broken.stdout).error, /policy\.yaml/);
});

test('audit writes nothing', () => {
  const p = project({ lines: [connect(), ...send({ final: 'unknown' })] });
  const before = spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(require('fs').readdirSync(${JSON.stringify(p.dir)}, { recursive: true }).sort()))`], { encoding: 'utf8' }).stdout;
  audit(p.dir, { env: p.env, now: NOW });
  const after = spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(require('fs').readdirSync(${JSON.stringify(p.dir)}, { recursive: true }).sort()))`], { encoding: 'utf8' }).stdout;
  assert.equal(after, before);
});
