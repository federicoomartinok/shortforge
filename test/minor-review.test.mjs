// Review of #47, minor items: the networks "approve" says it approved, the sha1
// in "audit", and the hook's gaps for typing a protected file into another terminal.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../cli/lib/audit.mjs';
import { actionKey } from '../cli/lib/external.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { check as protect } from '../hooks/protect-files.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';
import { passBlindQa } from './fixtures/blind-qa.mjs';

const temporary = [];
const folder = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temporary.push(dir);
  return dir;
};
after(() => temporary.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const hash = (name, bytes) => createHash(name).update(bytes).digest('hex');

// A tone stands in for a voice: a silent draft cannot be approved.
PROVIDERS.tone = {
  async synthesize() {
    return { samples: Float32Array.from({ length: 24000 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 440 * i) / 24000)), sampleRate: 24000 };
  },
};

test('approve prints explicit and inferred networks', async () => {
  const project = folder('sf-minor-');
  cpSync(fileURLToPath(new URL('../examples/demo-channel', import.meta.url)), project, { recursive: true, filter: (path) => !/[\/](out|qa-input)$/.test(path) });
  await renderItem(project, 'venus-day', { tts: 'tone' });
  passBlindQa(project, 'venus-day');
  const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: project, encoding: 'utf8' });
  const some = run('approve', 'venus-day', '--by', 'test', '--platforms', 'youtube');
  assert.equal(some.status, 0, some.stderr);
  assert.match(some.stdout, /approved for: youtube\s*$/);
  const inferred = run('approve', 'venus-day', '--by', 'test');
  assert.equal(inferred.status, 0, inferred.stderr);
  assert.match(inferred.stdout, /approved for: youtube \(from idea.json\)\s*$/);
  const all = run('approve', 'venus-day', '--by', 'test', '--platforms', 'youtube,tiktok,instagram,facebook');
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /approved for: youtube, tiktok, instagram, facebook\s*$/);
});

test('audit also compares the sha1 of the approval with the video that was sent', () => {
  const video = Buffer.from('the video that was sent');
  const sha256 = hash('sha256', video);
  const dir = folder('sf-audit-sha1-');
  const write = (path, data) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), data);
  };
  const key = actionKey({ id: 'a', videoSha256: sha256, network: 'fake', action: 'publish', target: '' });
  const base = { who: 'fixture', action: 'publish', network: 'fake', id: 'a', key, videoSha256: sha256 };
  const lines = [
    { at: '2026-01-01T00:00:00Z', who: 'cli', action: 'connect', network: 'fake', result: 'ok' },
    ...['planned', 'submitted', 'confirmed'].map((state) => ({ at: '2026-02-01T00:00:00Z', ...base, state })),
  ];
  write('work/a/state.json', JSON.stringify({ id: 'a', step: 'scheduled', owner: null, blocked: null, updatedAt: '2026-01-01T00:00:00Z' }));
  write('channel/policy.yaml', 'networks:\n  fake:\n    publish: approve\n');
  write('memory/actions.log', lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  write('work/a/out/video.mp4', video);
  const approval = (videoSha1) => JSON.stringify({ id: 'a', approvedBy: 'x', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4', videoSha1, videoSha256: sha256, platforms: ['fake'] });
  const findings = () => audit(dir, { env: { SHORTFORGE_HOME: join(dir, 'home') }, now: new Date('2026-06-01T12:00:00Z') }).findings;
  write('work/a/approval.json', approval(hash('sha1', video)));
  assert.deepEqual(findings(), []);
  write('work/a/approval.json', approval('0'.repeat(40)));
  const [finding, ...rest] = findings();
  assert.equal(rest.length, 0);
  assert.equal(finding.kind, 'unapproved-send');
  assert.match(finding.message, /sha1/);
});

const root = folder('sf-minor-hook-');
mkdirSync(join(root, 'work', 'a'), { recursive: true });
writeFileSync(join(root, 'work', 'a', 'approval.json'), '{}');
const decision = (command) => protect({ event: 'pre-shell', cwd: root, command }).decision;

test('typing a protected file into another terminal is refused', () => {
  const write = 'echo {} > work/a/approval.json';
  for (const command of [
    `tmux send-keys -t 1 '${write}' Enter`,
    `tmux send-keys -t 1 "${write}" C-m`,
    `tmux -L s send "${write}" Enter`,
    `tmux send-keys -t 1 'echo {} > work/a/appr' 'oval.json' Enter`,
    `tmux send-keys -t 1 'echo {} > work/a/appr"o"val.json' Enter`,
    `orca terminal send --terminal t1 --text "${write}" --enter`,
    `orca terminal send --terminal t1 --text 'echo {} > work/a/appr''oval.json'`,
    `screen -X stuff '${write}'`,
    `wezterm cli send-text '${write}'`,
    `zellij action write-chars '${write}'`,
    `tmux send-keys -t 1 'echo x > channel/policy.yaml' Enter`,
    `tmux send-keys -t 1 'echo x >> memory/actions.log' Enter`,
  ]) assert.equal(decision(command), 'block', command);
});

test('commands joined to "shortforge approve" are judged on their own', () => {
  const write = 'echo {} > work/a/approval.json';
  for (const command of [
    `shortforge approve a --by x; ${write}`,
    `shortforge approve a --by x && ${write}`,
    `shortforge approve a --by x || ${write}`,
    `shortforge approve a --by x | tee work/a/approval.json`,
    `shortforge approve a --by x\n${write}`,
    `true && shortforge approve a --by x; tmux send-keys -t 1 '${write}' Enter`,
  ]) assert.equal(decision(command), 'block', command);
  assert.equal(decision('shortforge approve a --by x'), 'allow');
});

test('typing something else into another terminal still works', () => {
  for (const command of ["tmux send-keys -t 1 'npm test' Enter", 'tmux list-sessions', 'orca terminal send --terminal t1 --text "ls" --enter', 'orca terminal list']) {
    assert.equal(decision(command), 'allow', command);
  }
});
