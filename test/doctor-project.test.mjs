// "doctor" tells a working installation from a project that is ready to make a
// video, and says nothing about the optional API connector nobody asked for.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctor, installed } from '../cli/lib/doctor.mjs';
import { init } from '../cli/lib/init.mjs';
import { sync } from '../cli/lib/sync.mjs';

const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-ready-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

const found = (root, name) => doctor(root).find((r) => r.name === name);
const write = (root, path, text) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
const run = (root, env = {}) => spawnSync(process.execPath, [cli, 'doctor', '--dir', root], {
  encoding: 'utf8',
  env: { ...process.env, SHORTFORGE_HOME: temp(), SHORTFORGE_KEYCHAIN: 'off', SHORTFORGE_YOUTUBE_CLIENT_ID: '', ...env },
});

test('a new project warns about the empty channel profile and the missing voice, without failing', () => {
  const root = temp();
  init(root);
  const profile = found(root, 'channel profile');
  assert.equal(profile.level, 'warn');
  assert.match(profile.detail, /channel\/profile\.md.*What it is, Language/);
  const voice = found(root, 'voice');
  assert.equal(voice.level, 'warn');
  assert.match(voice.detail, /silent draft cannot be approved.*--audio/);
  const result = run(root);
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /^project: not ready yet \(channel profile, voice\)/m);
});

test('a filled profile and a voice of your own make the project ready', () => {
  const root = temp();
  init(root);
  write(root, 'channel/profile.md', '# Channel profile\n\n- **What it is:** space facts\n- **Language:** English\n');
  write(root, 'tts/mine.mjs', 'export async function synthesize() {}\n');
  assert.equal(found(root, 'channel profile').level, 'ok');
  assert.equal(found(root, 'voice').level, 'ok');
  assert.match(run(root).stdout, /^project: ready$/m);
});

test('an answer written below its field counts', () => {
  const root = temp();
  init(root);
  write(root, 'channel/profile.md', '# Channel profile\n\n- **What it is:** space facts\n- **Never:**\n  - politics\n  - gossip\n- **Look:**\n\n## Notes\n');
  const profile = found(root, 'channel profile');
  assert.equal(profile.level, 'warn');
  assert.match(profile.detail, /: Look$/);
});

test('the installation is not ready with nothing generated or old hooks', () => {
  const ok = [{ level: 'ok', name: 'hooks' }, { level: 'warn', name: 'voice' }, { level: 'warn', name: 'AGENTS.md' }];
  assert.equal(installed(ok), true);
  for (const name of ['ffmpeg', 'hooks', 'hook files', 'sync', 'sync claude']) {
    assert.equal(installed([...ok, { level: 'warn', name }]), false, name);
  }
  assert.equal(installed([...ok, { level: 'fail', name: 'skills' }]), false);
  const root = temp();
  init(root);
  assert.match(run(root).stdout, /^installation: not ready/m);
});

test('a video made with your own recording counts as a voice; a silent one does not', () => {
  const root = temp();
  init(root);
  write(root, 'work/a/render-plan.json', JSON.stringify({ voice: { provider: 'silent' } }));
  assert.equal(found(root, 'voice').level, 'warn');
  write(root, 'work/b/render-plan.json', JSON.stringify({ voice: { provider: 'file', name: 'own.wav' } }));
  assert.equal(found(root, 'voice').level, 'ok');
});

test('the optional API connector is shown only to whoever set it up', () => {
  const root = temp();
  init(root);
  assert.doesNotMatch(run(root).stdout, /youtube/i);
  const asked = run(root, { SHORTFORGE_YOUTUBE_CLIENT_ID: 'demo-client' }).stdout;
  assert.match(asked, /youtube \(optional API, never tried against the real one\): client-ready/);
});

const synced = (...tools) => {
  const root = temp();
  init(root);
  if (tools.length) sync(root, tools);
  return root;
};
const generated = (root) => doctor(root).filter((r) => r.name.startsWith('sync'));
const settings = (root) => JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'));

test('skills, agents and settings of your own beside the generated ones are normal', () => {
  const root = synced('claude');
  write(root, '.claude/skills/mine/SKILL.md', '---\nname: mine\n---\nMine.\n');
  write(root, '.claude/agents/mine.md', '---\nname: mine\n---\nMine.\n');
  write(root, '.claude/settings.local.json', '{"hooks":{}}');
  assert.deepEqual(generated(root).map((r) => r.level), ['ok']);
});

test('your own file where sync writes one is a note, not a broken installation', () => {
  const root = synced('claude');
  const [role] = readdirSync(join(root, 'roles'));
  write(root, `.claude/agents/${role}`, '---\nname: mine\n---\nMine.\n');
  const mine = settings(root);
  delete mine.env;
  mine.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] });
  write(root, '.claude/settings.json', JSON.stringify(mine));
  const [result] = generated(root);
  assert.equal(result.level, 'ok', result.detail);
  assert.match(result.detail, /your own, left alone:.*\.claude\/settings\.json/);
  assert.match(result.detail, new RegExp(`\\.claude/agents/${role}`));
  assert.equal(installed(generated(root)), true);
});

test('your own hook settings without the guard keep the installation not ready', () => {
  const root = synced('claude');
  const narrowed = settings(root);
  delete narrowed.env;
  narrowed.hooks.PreToolUse[0].matcher = 'Write';
  for (const mine of [{ hooks: {} }, narrowed]) {
    write(root, '.claude/settings.json', JSON.stringify(mine));
    const [result] = generated(root);
    assert.equal(result.level, 'warn');
    assert.match(result.detail, /\.claude\/settings\.json.*does not run the ShortForge guard/);
    assert.equal(installed(generated(root)), false);
  }
});

test('a generated file that is missing or out of date still counts, next to your own', () => {
  const root = synced('claude');
  const [first, second] = readdirSync(join(root, 'roles'));
  write(root, `.claude/agents/${first}`, '---\nname: mine\n---\nMine.\n');
  rmSync(join(root, '.claude/agents', second));
  let [result] = generated(root);
  assert.equal(result.level, 'fail');
  assert.match(result.detail, new RegExp(`out of date: \\.claude/agents/${second}`));
  sync(root, ['claude']);
  write(root, `.claude/agents/${second}`, `${readFileSync(join(root, '.claude/agents', second), 'utf8')}\nold line\n`);
  [result] = generated(root);
  assert.equal(result.level, 'fail');
});

test('settings of a tool that was never synced are only yours', () => {
  const root = synced('codex');
  write(root, '.claude/settings.json', '{"hooks":{}}');
  assert.equal(installed(generated(root)), true, JSON.stringify(generated(root)));

  const bare = synced();
  write(bare, '.claude/settings.json', '{"hooks":{}}');
  assert.equal(installed(generated(bare)), false);
});
