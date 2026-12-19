import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check as media } from '../hooks/block-media.mjs';
import { check as encoding } from '../hooks/check-encoding.mjs';
import { check as protect, MARKER } from '../hooks/protect-files.mjs';

const shell = (command) => ({ event: 'pre-shell', command });

test('media: blocks players', () => {
  for (const command of [
    'ffplay out.mp4', 'cd out && vlc a.mkv', '"/opt/tools/mpv" a.webm', 'sudo aplay a.wav', 'start out.mp4',
    'start "" clip.mov', 'open render.mp4', 'xdg-open a.mp3', 'Invoke-Item .\\a.mp4', 'ffplay.exe -nodisp a.wav',
    '(New-Object Media.SoundPlayer "a.wav").Play()',
  ]) assert.equal(media(shell(command)).decision, 'block', command);
});

test('media: allows normal work', () => {
  for (const command of [
    'ffmpeg -i in.mp4 -frames:v 1 frame.png', 'ffprobe out.mp4', 'rg ffplay docs/', 'grep -r "vlc" .',
    'echo "do not use ffplay"', 'ls out/*.mp4', 'npm start', 'open README.md', 'git commit -m "block mpv"',
  ]) assert.equal(media(shell(command)).decision, 'allow', command);
});

const dir = mkdtempSync(join(tmpdir(), 'sf-hooks-'));
writeFileSync(join(dir, 'gen.md'), `---\nname: a\n---\n<!-- ${MARKER} -->\n`);
writeFileSync(join(dir, 'doc.md'), `Files say "${MARKER}" at the top.\n`);
writeFileSync(join(dir, 'bad.md'), 'cafÃ©');
writeFileSync(join(dir, 'good.md'), 'café, ÃO, “quoted”');
const write = (path) => ({ event: 'pre-write', cwd: dir, paths: [path] });

test('protect: blocks approvals and generated files', () => {
  for (const path of ['work/a/approval.json', 'work\\a\\approval.json', 'work/a/out/v.mp4', 'gen.md']) {
    assert.equal(protect(write(path)).decision, 'block', path);
  }
  for (const command of ['echo {} > work/a/approval.json', 'cp x.json work/a/approval.json', 'Set-Content work\\a\\approval.json x', 'rm work/a/approval.json']) {
    assert.equal(protect(shell(command)).decision, 'block', command);
  }
});

test('protect: allows sources and reading approvals', () => {
  for (const path of ['work/a/script.json', 'doc.md', 'new-file.md', 'out-notes.md']) {
    assert.equal(protect(write(path)).decision, 'allow', path);
  }
  for (const command of ['cat work/a/approval.json', 'git diff work/a/approval.json', 'echo ok > notes.txt']) {
    assert.equal(protect(shell(command)).decision, 'allow', command);
  }
});

test('encoding: warns on mojibake only', () => {
  const after = (path) => encoding({ event: 'post-write', cwd: dir, paths: [path] }).decision;
  assert.equal(after('bad.md'), 'warn');
  assert.equal(after('good.md'), 'allow');
});

const runner = fileURLToPath(new URL('../hooks/run.mjs', import.meta.url));
const run = (tool, phase, tool_name, tool_input) =>
  spawnSync(process.execPath, [runner, tool, phase], { input: JSON.stringify({ cwd: dir, tool_name, tool_input }), encoding: 'utf8' });

// Claude Code gets a JSON decision (plus exit 2 outside Windows); the rest, exit 2.
const denied = (tool, result) => {
  if (tool !== 'claude') return result.status === 2;
  const decision = result.stdout && JSON.parse(result.stdout).hookSpecificOutput?.permissionDecision;
  assert.equal(result.status, decision === 'deny' && process.platform !== 'win32' ? 2 : 0, result.stderr);
  return decision === 'deny';
};

test('runner: translates each tool payload, both directions', () => {
  const cases = [
    ['claude', 'Bash', { command: 'ffplay a.mp4' }, { command: 'ls' }],
    ['claude', 'Write', { file_path: 'work/a/approval.json' }, { file_path: 'work/a/idea.json' }],
    ['codex', 'Bash', { command: 'ffplay a.mp4' }, { command: 'ls' }],
    ['codex', 'apply_patch', { command: '*** Begin Patch\n*** Add File: work/a/approval.json\n+{}\n' }, { command: '*** Begin Patch\n*** Add File: notes.md\n+x\n' }],
    ['gemini', 'run_shell_command', { command: 'vlc a.mp4' }, { command: 'ls' }],
    ['gemini', 'write_file', { file_path: 'gen.md' }, { file_path: 'doc.md' }],
  ];
  for (const [tool, name, bad, good] of cases) {
    assert.equal(denied(tool, run(tool, 'pre', name, bad)), true, `${tool} ${name} bad`);
    assert.equal(denied(tool, run(tool, 'pre', name, good)), false, `${tool} ${name} good`);
  }
  assert.match(run('claude', 'post', 'Edit', { file_path: 'bad.md' }).stdout, /encoding/);
  assert.equal(run('claude', 'post', 'Edit', { file_path: 'good.md' }).stdout, '');
});

test('runner: a broken payload blocks instead of passing', () => {
  const result = spawnSync(process.execPath, [runner, 'claude', 'pre'], { input: 'not json', encoding: 'utf8' });
  assert.equal(denied('claude', result), true);
});

test('single hooks follow the neutral stdin/stdout contract', () => {
  const script = fileURLToPath(new URL('../hooks/block-media.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { input: JSON.stringify(shell('ffplay a.mp4')), encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).decision, 'block');
});

test('blind QA isolation: only qa-input, only for that subagent', () => {
  // 2 stands for "denied", whatever the platform does with the exit code.
  const call = (agent_type, tool_name, tool_input) => (denied('claude', spawnSync(process.execPath, [runner, 'claude', 'pre'], {
    input: JSON.stringify({ cwd: dir, agent_type, tool_name, tool_input }), encoding: 'utf8',
  })) ? 2 : 0);
  assert.equal(call('blind-qa', 'Read', { file_path: 'work/a/qa-input/sheet.jpg' }), 0);
  assert.equal(call('blind-qa', 'Read', { file_path: '.claude/skills/blind-qa/SKILL.md' }), 0);
  assert.equal(call('blind-qa', 'Glob', { path: 'work/a/qa-input', pattern: '*' }), 0);
  assert.equal(call('blind-qa', 'Glob', { path: 'work/a/qa-input', pattern: '*.{png,jpg}' }), 0);
  for (const pattern of ['{sheet.jpg,cover.jpg}', '*.{png, jpg}', '{sheet,cover}.{jpg,png}', '.hidden']) {
    assert.equal(call('blind-qa', 'Glob', { path: 'work/a/qa-input', pattern }), 0, pattern);
  }
  for (const pattern of ['.?', '.*/*', '.[!a]/*', '*/.*', '{.,x}*', '.@(.)/*', '{a,b/c}', '{a']) {
    assert.equal(call('blind-qa', 'Glob', { path: 'work/a/qa-input', pattern }), 2, pattern);
  }
  assert.equal(call('blind-qa', 'Glob', { pattern: 'work/a/qa-input/**/*' }), 0);
  const input = join(dir, 'work', 'a', 'qa-input').replaceAll('\\', '/');
  assert.equal(call('blind-qa', 'Glob', { pattern: `${input}/*.jpg` }), 0, 'absolute, inside');
  assert.equal(call('blind-qa', 'Glob', { pattern: `${dir.replaceAll('\\', '/')}/work/a/*.json` }), 2, 'absolute, outside');
  for (const pattern of ['{..,x}/*', '{/etc,x}/*', '*/{a,..}', '.{.,x}/*', '{{x},/etc}/*', '{,.}./*', '[.][.]/*']) {
    assert.equal(call('blind-qa', 'Glob', { path: 'work/a/qa-input', pattern }), 2, pattern);
  }
  for (const [tool, input] of [
    ['Glob', { pattern: 'work/a/*' }],
    ['Read', { file_path: 'work/a/script.json' }],
    ['Read', { file_path: 'work/a/qa-input/../script.json' }],
    ['Grep', { pattern: 'Venus' }],
    ['Glob', { pattern: '**/*.json' }],
    ['Glob', { path: 'work/a/qa-input', pattern: '../*.json' }],
  ]) assert.equal(call('blind-qa', tool, input), 2, `${tool} ${JSON.stringify(input)}`);
  assert.equal(call('scriptwriter', 'Read', { file_path: 'work/a/script.json' }), 0);
  assert.equal(call(undefined, 'Read', { file_path: 'work/a/script.json' }), 0);
});
