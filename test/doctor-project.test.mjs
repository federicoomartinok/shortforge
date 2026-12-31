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
  // Nor do the tones of the examples, or a video made with them.
  write(root, 'tts/tones.mjs', readFileSync(new URL('../examples/demo-channel/tts/tones.mjs', import.meta.url), 'utf8'));
  write(root, 'work/c/render-plan.json', JSON.stringify({ voice: { provider: 'tones', standIn: 'tones' } }));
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

const HOOK_FILES = {
  claude: '.claude/settings.json', codex: '.codex/hooks.json', gemini: '.gemini/settings.json',
  cursor: '.cursor/hooks.json', devin: '.devin/hooks.v1.json', copilot: '.github/hooks/shortforge.json',
};

// Every ShortForge entry, copied with its mark, plus a hook of your own.
test('your own hook file with the whole guard is kept by sync and is a note, in every tool', () => {
  for (const [tool, path] of Object.entries(HOOK_FILES)) {
    const root = synced(tool);
    const mine = JSON.parse(readFileSync(join(root, path), 'utf8'));
    Object.values(mine.hooks ?? mine)[0].push({ matcher: 'Bash', command: 'echo mine' });
    const text = JSON.stringify(mine);
    write(root, path, text);
    const [result] = generated(root);
    assert.equal(result.level, 'ok', `${tool}: ${result.detail}`);
    assert.ok(result.detail.includes(`your own, left alone: ${path}`), `${tool}: ${result.detail}`);
    assert.ok(sync(root, [tool]).conflicts.includes(path), tool);
    assert.equal(readFileSync(join(root, path), 'utf8'), text, tool);
  }
});

test('your own settings added to a generated hook file are kept by sync', () => {
  const root = synced('claude');
  const text = JSON.stringify({ ...settings(root), permissions: { ...settings(root).permissions, allow: [] } });
  write(root, '.claude/settings.json', text);
  sync(root, ['claude']);
  assert.equal(readFileSync(join(root, '.claude/settings.json'), 'utf8'), text);
});

test('a changed guard, a narrower matcher or hooks switched off keep the installation not ready', () => {
  for (const [tool, path] of [['claude', '.claude/settings.json'], ['codex', '.codex/hooks.json']]) {
    for (const change of [
      (json) => { json.hooks.PreToolUse[0].hooks[0].command = 'echo mine'; },
      (json) => { json.hooks.PreToolUse[0].matcher = 'Bash'; json.hooks.Stop = [{ hooks: [{ type: 'command', command: 'echo mine' }] }]; },
      (json) => { json.disableAllHooks = true; },
    ]) {
      const root = synced(tool);
      const mine = JSON.parse(readFileSync(join(root, path), 'utf8'));
      change(mine);
      write(root, path, JSON.stringify(mine));
      const [result] = generated(root);
      assert.equal(result.level, 'warn', `${tool}: ${result.detail}`);
      assert.match(result.detail, /does not run the ShortForge guard/);
      assert.equal(installed(generated(root)), false);
    }
  }
});

test('an older generated hook file is still brought up to date', () => {
  const root = synced('codex');
  const current = readFileSync(join(root, '.codex/hooks.json'), 'utf8');
  write(root, '.codex/hooks.json', current.replaceAll('run.mjs', 'run.mjs ').replace('apply_patch', 'patch'));
  assert.equal(generated(root)[0].level, 'fail');
  sync(root, ['codex']);
  assert.equal(readFileSync(join(root, '.codex/hooks.json'), 'utf8'), current);
});

const rules = (root) => settings(root).permissions.deny;
const claudeSettings = '.claude/settings.json';

test('sync writes the deny rules for both shells, and no rule on "gh api"', () => {
  const deny = rules(synced('claude'));
  for (const file of ['.env', '.env.local', '.env.*.local', 'secrets/**']) assert.ok(deny.includes(`Read(//**/${file})`), file);
  for (const command of ['git reset --hard*', 'git -C * reset --hard*', 'git clean *', 'git checkout .', 'git checkout -- *',
    'git restore *', 'git stash drop*', 'git stash clear*', 'git push *--force*', 'git push -f*', 'gh pr merge *']) {
    for (const shell of ['Bash', 'PowerShell']) assert.ok(deny.includes(`${shell}(${command})`), `${shell}(${command})`);
  }
  assert.ok(!deny.some((rule) => rule.includes('gh api')));
  assert.equal(new Set(deny).size, deny.length);
});

test('the deny rules stop a checkout over files with words between, and not a change of branch', () => {
  // As the rules are read: "*" stands for any text, the rest is literal.
  const patterns = (shell) => rules(synced('claude')).filter((rule) => rule.startsWith(`${shell}(`))
    .map((rule) => new RegExp(`^${rule.slice(shell.length + 1, -1).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`));
  for (const shell of ['Bash', 'PowerShell']) {
    const deny = patterns(shell);
    const stopped = (command) => deny.some((pattern) => pattern.test(command));
    for (const command of ['git checkout -q -- notes.md', 'git checkout HEAD -- notes.md',
      'git -C folder checkout -- notes.md', 'git -C folder checkout -q -- notes.md']) assert.ok(stopped(command), `${shell}: ${command}`);
    for (const command of ['git checkout main', 'git checkout -b new', 'git -C folder checkout main']) assert.ok(!stopped(command), `${shell}: ${command}`);
  }
});

// How Claude Code reads a rule, from https://code.claude.com/docs/en/permissions:
// "*" is any text, spaces included; a final " *" that is the only wildcard also
// matches the bare command; each part of a chained command is compared by itself;
// PowerShell ignores case. The commands are only compared as text, never run.
function denies(deny, shell, command) {
  const patterns = deny.filter((rule) => rule.startsWith(`${shell}(`)).map((rule) => {
    const text = rule.slice(shell.length + 1, -1);
    const bare = text.endsWith(' *') && text.indexOf('*') === text.length - 1;
    const source = (bare ? text.slice(0, -2) : text).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp(`^${source}${bare ? '( .*)?' : ''}$`, shell === 'PowerShell' ? 'si' : 's');
  });
  const parts = command.match(/(?:"[^"]*"|'[^']*'|[^"'&|;\n])+/g).map((part) => part.trim());
  return parts.some((part) => patterns.some((pattern) => pattern.test(part)));
}

test('the deny rules stop discarding a whole folder, and the same losses in another folder', () => {
  const deny = rules(synced('claude'));
  for (const shell of ['Bash', 'PowerShell']) {
    for (const command of [
      'git checkout .', 'git checkout -q .', 'git checkout HEAD .', 'git checkout -q HEAD .', 'git status && git checkout -q .',
      'git -C folder checkout .', 'git -C folder checkout -q .', 'git -C folder checkout HEAD .', 'git -C "my folder" checkout -q HEAD .',
      'git -C folder restore .', 'git -C folder restore notes.md', 'git -C folder restore --source=HEAD~1 notes.md',
      'git -C folder stash drop', 'git -C folder stash drop stash@{1}', 'git -C folder stash clear',
      'git -C folder push --force', 'git -C folder push origin new --force', 'git -C folder push --force-with-lease origin new',
      'git -C folder push -f', 'git -C folder push -f origin new', 'git -C folder push origin new -f',
    ]) assert.ok(denies(deny, shell, command), `${shell} lets through: ${command}`);
    for (const command of [
      'git checkout main', 'git checkout -q main', 'git checkout -b new', 'git checkout -b new origin/main', 'git checkout -b fix-1.2', 'git switch -c new',
      'git checkout -b new && git add .', 'git checkout main; git diff .',
      'git add .', 'git commit -m "Discard with checkout ."', 'git commit -m "Say why restore and stash drop are denied"', 'git commit -m "No push --force"',
      'git push', 'git push -u origin new', 'git push --follow-tags origin new',
      'git stash push -m "half done"', 'git stash list', 'git stash pop', 'git stash apply stash@{0}',
      'git -C folder checkout main', 'git -C folder checkout -q main', 'git -C folder checkout -b new', 'git -C folder add .', 'git -C folder status',
      'git -C folder checkout -b new && git -C folder add .',
      'git -C folder commit -m "Restore the title"', 'git -C folder commit -m "restore the title"', 'git -C folder commit -m "Explain checkout of a folder ."',
      'git -C folder commit -m "Push the title up"', 'git -C folder commit -m "Drop the stash"', 'git -C folder commit -F message.txt',
      'git -C folder push', 'git -C folder push -u origin new', 'git -C folder push --follow-tags origin new',
      'git -C folder stash push -m "half done"', 'git -C folder stash list', 'git -C folder stash pop', 'git -C folder stash apply stash@{0}',
    ]) assert.ok(!denies(deny, shell, command), `${shell} refuses: ${command}`);
  }
});

test('permissions of your own in the generated settings are kept, and no rule is doubled', () => {
  const root = synced('claude');
  const ours = rules(root);
  const mine = settings(root);
  mine.permissions = { allow: ['Bash(ls)'], deny: ['Bash(rm *)', ours[0]] };
  write(root, claudeSettings, JSON.stringify(mine));
  assert.equal(generated(root)[0].level, 'fail');
  sync(root, ['claude']);
  const { permissions } = settings(root);
  assert.deepEqual(permissions.allow, ['Bash(ls)']);
  assert.deepEqual([...permissions.deny].sort(), ['Bash(rm *)', ...ours].sort());
  assert.deepEqual(sync(root, ['claude']).written, []);
  assert.equal(generated(root)[0].level, 'ok');
});

test('settings holding only your permissions get the hooks and the rules added', () => {
  const root = synced();
  const mine = { permissions: { allow: ['Bash(ls)'], deny: ['Bash(rm *)'] } };
  write(root, claudeSettings, JSON.stringify(mine));
  assert.equal(installed(generated(root)), false);
  assert.ok(!generated(root).some((r) => r.level === 'fail'), JSON.stringify(generated(root)));
  assert.deepEqual(sync(root, ['claude']).conflicts, []);
  const merged = settings(root);
  assert.ok(merged.hooks.PreToolUse);
  assert.deepEqual(merged.permissions.allow, mine.permissions.allow);
  assert.equal(merged.permissions.deny[0], 'Bash(rm *)');
  assert.ok(merged.permissions.deny.includes('Bash(gh pr merge *)'));
  assert.equal(installed(generated(root)), true);
});

test('settings of your own with anything else, or a list sync cannot read, are not touched', () => {
  for (const mine of [{ model: 'mine', permissions: { deny: [] } }, { permissions: { deny: 'Bash(rm *)' } }, { permissions: [] }]) {
    const root = synced();
    const text = JSON.stringify(mine);
    write(root, claudeSettings, text);
    assert.ok(sync(root, ['claude']).conflicts.includes(claudeSettings), text);
    assert.equal(readFileSync(join(root, claudeSettings), 'utf8'), text);
  }
});
