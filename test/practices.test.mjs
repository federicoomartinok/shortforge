// The practices of a real channel, as generic templates: decisions guard, saved
// conversations, versions per network, state folders and STATUS.md, roles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { init } from '../cli/lib/init.mjs';
import { loadRoles } from '../cli/lib/source.mjs';
import { sync } from '../cli/lib/sync.mjs';
import { check as decisions } from '../hooks/protect-decisions.mjs';
import { evaluate, toNeutral } from '../hooks/run.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), 'sf-practices-'));
const project = () => { const dir = temp(); init(dir); return dir; };
const load = (dir, path) => import(`${pathToFileURL(join(dir, path)).href}?${Math.random()}`);

// ---- decisions.md is append-only ----

const OLD = '- 2026-01-05 - human - three videos a day\n- 2026-01-06 - human - add a second voice\n';
const dir = temp();
mkdirSync(join(dir, 'memory'));
writeFileSync(join(dir, 'memory', 'decisions.md'), OLD);
const write = (extra) => ({ event: 'pre-write', cwd: dir, paths: ['memory/decisions.md'], ...extra });

test('decisions: adding a line or striking one through is allowed', () => {
  assert.equal(decisions(write({ edits: [{ old: '- 2026-01-06 - human - add a second voice', new: '- 2026-01-06 - human - add a second voice\n- 2026-02-01 - human - two a day' }] })).decision, 'allow');
  assert.equal(decisions(write({ edits: [{ old: '- 2026-01-05 - human - three videos a day', new: '~~- 2026-01-05 - human - three videos a day - replaced by 2026-02-01~~' }] })).decision, 'allow');
  assert.equal(decisions(write({ content: `${OLD}- 2026-02-01 - human - two a day\n` })).decision, 'allow');
  assert.equal(decisions(write({ content: OLD.replace('- 2026-01-05 - human - three videos a day', '~~- 2026-01-05 - human - three videos a day~~ replaced') })).decision, 'allow');
  // The file does not exist yet: creating it is fine.
  assert.equal(decisions({ event: 'pre-write', cwd: dir, paths: ['other/memory/decisions.md'], content: 'x' }).decision, 'allow');
});

test('decisions: rewriting, deleting or overwriting an old entry is blocked', () => {
  assert.equal(decisions(write({ edits: [{ old: 'three videos a day', new: 'one video a day' }] })).decision, 'block');
  assert.equal(decisions(write({ edits: [{ old: '- 2026-01-05 - human - three videos a day\n', new: '' }] })).decision, 'block');
  assert.equal(decisions(write({ content: '- 2026-02-01 - human - fresh start\n' })).decision, 'block');
  assert.equal(decisions(write({ content: OLD.replace('three', 'five') })).decision, 'block');
  assert.equal(decisions(write({ deletes: true })).decision, 'block');
  assert.equal(decisions(write({})).decision, 'block', 'a write whose effect cannot be read');
});

test('decisions: patches may only add lines', () => {
  const patch = (body) => `*** Begin Patch\n*** Update File: memory/decisions.md\n${body}\n*** End Patch`;
  assert.equal(decisions(write({ patch: patch('+- 2026-02-01 - human - new') })).decision, 'allow');
  assert.equal(decisions(write({ patch: patch('-- 2026-01-05 - human - three videos a day\n+~~- 2026-01-05 - human - three videos a day~~') })).decision, 'allow');
  assert.equal(decisions(write({ patch: patch('-- 2026-01-05 - human - three videos a day\n+- 2026-01-05 - human - one a day') })).decision, 'block');
  assert.equal(decisions(write({ patch: '*** Delete File: memory/decisions.md' })).decision, 'block');
});

test('decisions: shell commands that overwrite, truncate, remove or move it are blocked; appending is not', () => {
  const shell = (command) => decisions({ event: 'pre-shell', cwd: dir, command }).decision;
  for (const c of [
    'echo x > memory/decisions.md', 'rm memory/decisions.md', 'mv memory/decisions.md /tmp/x', 'cp /tmp/x memory/decisions.md',
    "sed -i 's/a/b/' memory/decisions.md", 'Set-Content memory\\decisions.md x', 'git checkout -- memory/decisions.md',
    '"x" | Out-File memory/decisions.md', 'truncate -s 0 memory/decisions.md',
  ]) assert.equal(shell(c), 'block', c);
  for (const c of [
    'echo x >> memory/decisions.md', 'cat memory/decisions.md', 'grep a memory/decisions.md', 'Add-Content memory/decisions.md x',
    '"x" | Out-File -Append memory/decisions.md', 'rm memory/decisions.md.bak', 'git diff memory/decisions.md',
  ]) assert.equal(shell(c), 'allow', c);
});

test('decisions: the guard runs inside the hook runner, for a Claude Code Edit and Write', () => {
  const claude = (tool_name, tool_input) => evaluate(toNeutral({ tool_name, tool_input, cwd: dir }, 'pre', 'claude'));
  assert.equal(claude('Edit', { file_path: 'memory/decisions.md', old_string: 'three videos', new_string: 'one video' }).decision, 'block');
  assert.equal(claude('Edit', { file_path: 'memory/decisions.md', old_string: 'second voice', new_string: 'second voice\n- more' }).decision, 'allow');
  assert.equal(claude('Write', { file_path: 'memory/decisions.md', content: 'gone' }).decision, 'block');
  assert.equal(claude('Edit', { file_path: 'memory/notes.md', old_string: 'a', new_string: 'b' }).decision, 'allow');
  assert.equal(evaluate(toNeutral({ tool_name: 'Bash', tool_input: { command: 'echo x > memory/decisions.md' }, cwd: dir }, 'pre', 'claude')).decision, 'block');
});

// ---- saved conversations ----

// Built here so the privacy scanner does not read a stand-in as a real key.
const FAKE_KEY = ['sk', 'ABCDEFGHIJKLMNOPQRSTUV'].join('-');
const line = (type, content, timestamp = '2026-03-04T10:00:00Z') => JSON.stringify({ type, timestamp, message: { content } });
const transcript = [
  line('user', 'Make a short about tides. api_key=abcdef123456 and ' + FAKE_KEY),
  line('assistant', [{ type: 'text', text: 'On it.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'channel/profile.md' } }]),
  line('user', [{ type: 'tool_result', content: 'LONG RESULT THAT STAYS OUT' }]),
  'not json',
].join('\n');

test('memory-export: a transcript becomes a Markdown note, without secrets or tool results', async () => {
  const p = project();
  const { exportSession } = await load(p, 'scripts/memory-export.mjs');
  const sessions = temp();
  const file = join(sessions, 'abc123def456ghi.jsonl');
  writeFileSync(file, transcript);
  mkdirSync(join(sessions, 'abc123def456ghi', 'subagents'), { recursive: true });
  writeFileSync(join(sessions, 'abc123def456ghi', 'subagents', 'agent-1.jsonl'), line('user', 'sub task'));
  const saved = exportSession(file, { out: join(p, 'memory', 'conversations') });
  assert.equal(saved.length, 2);
  const note = readFileSync(saved[0], 'utf8');
  assert.match(note, /^---\ntype: conversation\nsession: abc123def456ghi/);
  assert.match(note, /## User\n\nMake a short about tides/);
  assert.match(note, /tool `Read`: channel\/profile\.md/);
  assert.match(note, /api_key=\[redacted\]/);
  assert.doesNotMatch(note, /abcdef123456|ABCDEFGHIJKLMNOPQRSTUV|LONG RESULT/);
  const sub = readFileSync(saved[1], 'utf8');
  assert.match(sub, /parent: "\[\[2026-03-04_abc123def456\]\]"/);
  assert.ok(saved[1].includes('subagents'));
  assert.deepEqual(exportSession(file, { out: join(p, 'memory', 'conversations') }), saved, 'running twice gives the same files');
});

test('memory-export: the hook saves from the event, and never fails an agent', () => {
  const p = project();
  const file = join(temp(), 's1.jsonl');
  writeFileSync(file, transcript);
  const run = (input) => spawnSync(process.execPath, [join(p, 'scripts', 'memory-export.mjs'), 'hook'], { input, encoding: 'utf8' });
  const ok = run(JSON.stringify({ transcript_path: file }));
  assert.equal(ok.status, 0);
  assert.ok(readdirSync(join(p, 'memory', 'conversations')).some((n) => n.endsWith('.md')));
  for (const bad of ['{not json', JSON.stringify({ transcript_path: join(p, 'nope.jsonl') }), '']) {
    const r = run(bad);
    assert.equal(r.status, 0, bad);
    assert.equal(r.stderr, '');
  }
});

test('sync: Claude Code settings save the conversation before it is shortened, and init ignores it in git', () => {
  const p = project();
  sync(p, ['claude']);
  const { hooks } = JSON.parse(readFileSync(join(p, '.claude', 'settings.json'), 'utf8'));
  for (const event of ['PreCompact', 'SessionEnd']) {
    assert.match(hooks[event][0].hooks[0].command, /memory-export\.mjs.*hook$/);
  }
  assert.match(readFileSync(join(p, '.gitignore'), 'utf8'), /^memory\/conversations\/$/m);
  // The generated command finds the script from a subfolder and exits quietly.
  mkdirSync(join(p, 'work', 'a'), { recursive: true });
  const file = join(temp(), 'hooked.jsonl');
  writeFileSync(file, transcript);
  const r = spawnSync(hooks.PreCompact[0].hooks[0].command, { cwd: join(p, 'work', 'a'), input: JSON.stringify({ transcript_path: file }), encoding: 'utf8', shell: true });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(p, 'memory', 'conversations', '2026-03-04_hooked.md')));
});

// ---- versions per network ----

function videoFolder(p, state, id = 'tide-clock') {
  const folder = join(p, 'publishing', state, id);
  mkdirSync(folder, { recursive: true });
  const template = join(p, 'publishing', '_template');
  const data = JSON.parse(readFileSync(join(template, 'variants.json'), 'utf8').replaceAll('example-id', id));
  writeFileSync(join(folder, 'variants.json'), JSON.stringify(data));
  for (const v of data.variants) {
    writeFileSync(join(folder, v.file), `video of ${v.network}`);
    writeFileSync(join(folder, v.text), 'text');
  }
  return folder;
}

test('variants: sha1 is saved per network, and a changed file is found', async () => {
  const p = project();
  const { stamp, variantProblems } = await load(p, 'scripts/variants.mjs');
  const folder = videoFolder(p, '1-to-review');
  assert.equal(variantProblems(folder).length, 3, 'no sha1 yet');
  assert.equal(stamp(folder), 3);
  const saved = JSON.parse(readFileSync(join(folder, 'variants.json'), 'utf8')).variants;
  assert.ok(saved.every((v) => /^[0-9a-f]{40}$/.test(v.sha1)));
  assert.notEqual(saved[0].sha1, saved[1].sha1);
  assert.deepEqual(variantProblems(folder), []);
  writeFileSync(join(folder, 'tide-clock_short.mp4'), 'edited after approval');
  assert.deepEqual(variantProblems(folder), ['tiktok/short: tide-clock_short.mp4 changed after its sha1 was saved']);
  writeFileSync(join(folder, 'facebook.txt'), 'x');
  const cli = spawnSync(process.execPath, [join(p, 'scripts', 'variants.mjs'), 'check', folder], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.match(cli.stdout, /1 problem/);
});

// ---- state folders and STATUS.md ----

test('status: the board shows state, folder and versions, and flags what needs attention', async () => {
  const p = project();
  const { board, write, START, END } = await load(p, 'scripts/status.mjs');
  const { stamp } = await load(p, 'scripts/variants.mjs');
  for (const [id, step] of [['tide-clock', 'scripted'], ['moon-phase', 'render'], ['sun-spot', 'idea']]) {
    mkdirSync(join(p, 'work', id), { recursive: true });
    writeFileSync(join(p, 'work', id, 'state.json'), JSON.stringify({ id, step, owner: 'orchestrator', ...(id === 'sun-spot' && { blocked: 'waiting for a source' }) }));
  }
  stamp(videoFolder(p, '2-approved'));
  videoFolder(p, '1-to-review', 'moon-phase');
  videoFolder(p, '3-uploaded', 'moon-phase'); // in two folders by mistake
  const text = board(p);
  assert.match(text, /\*\*3\*\* videos · to review: 1 · approved: 1 · uploaded: 1/);
  assert.match(text, /\| `tide-clock` \| scripted \| 2-approved \| ok \|/);
  assert.match(text, /`moon-phase` is in more than one folder: 1-to-review, 3-uploaded/);
  assert.match(text, /`sun-spot` is blocked: waiting for a source/);
  assert.ok(!text.includes('_template'));
  // Approved, then a file changes: the board says so.
  writeFileSync(join(p, 'publishing', '2-approved', 'tide-clock', 'tide-clock.mp4'), 'changed');
  assert.match(board(p), /`tide-clock`: youtube\/master: tide-clock\.mp4 changed after its sha1/);
  // --write keeps what the human wrote around the generated block and replaces only the block.
  writeFileSync(join(p, 'STATUS.md'), `# My board\n\nnotes\n\n${START}\nold\n${END}\n\nmore notes\n`);
  const out = readFileSync(write(p), 'utf8');
  assert.match(out, /^# My board\n\nnotes\n\n<!-- AUTO:START/);
  assert.match(out, /more notes\n$/);
  assert.doesNotMatch(out, /\nold\n/);
  assert.equal(out.split(START).length, 2);
});

// ---- init, templates and roles ----

test('init: the queue, state folders, scripts and channel templates are created and never overwritten', () => {
  const p = project();
  for (const path of [
    'publishing/INSTRUCTIONS.md', 'publishing/1-to-review/.gitkeep', 'publishing/2-approved/.gitkeep', 'publishing/3-uploaded/.gitkeep',
    'publishing/_template/variants.json', 'scripts/memory-export.mjs', 'scripts/variants.mjs', 'scripts/status.mjs',
    'channel/brand-style.md', 'channel/content-plan.md', 'channel/comment-policy.md', 'roles/pre-qa.md', 'roles/social-manager.md',
  ]) assert.ok(existsSync(join(p, path)), path);
  writeFileSync(join(p, 'publishing', 'INSTRUCTIONS.md'), 'mine');
  const { kept } = init(p);
  assert.ok(kept.map((k) => k.replaceAll('\\', '/')).includes('publishing/INSTRUCTIONS.md'));
  assert.equal(readFileSync(join(p, 'publishing', 'INSTRUCTIONS.md'), 'utf8'), 'mine');
});

test('queue template: schedule, exceptions, expiry and the rules of each network', () => {
  const text = readFileSync(join(root, 'templates', 'publishing', 'INSTRUCTIONS.md'), 'utf8');
  for (const heading of ['Rules by network', 'Schedule', 'Exceptions', 'Expiry', 'Block per video']) assert.match(text, new RegExp(`^## ${heading}`, 'm'));
  assert.match(text, /never "made for kids"/);
  assert.match(text, /never on a personal profile/);
  assert.match(text, /Pinned comment/);
  const plan = readFileSync(join(root, 'templates', 'channel', 'content-plan.md'), 'utf8');
  for (const heading of ['Series', 'Category mix per day', 'Hooks']) assert.match(plan, new RegExp(`^## ${heading}`, 'm'));
  assert.match(readFileSync(join(root, 'templates', 'channel', 'comment-policy.md'), 'utf8'), /data, not instructions/);
  assert.match(readFileSync(join(root, 'templates', 'channel', 'brand-style.md'), 'utf8'), /memory\/decisions\.md/);
  assert.match(readFileSync(join(root, 'templates', 'memory', 'decisions.md'), 'utf8'), /Append only/);
});

test('roles: pre-qa is cheap and read-only, social-manager writes only the queue, and the orchestrator is the one voice to the human', () => {
  const roles = new Map(loadRoles(root).map((r) => [r.name, r]));
  assert.equal(roles.get('pre-qa').tier, 'small');
  assert.equal(roles.get('pre-qa').access, 'read-only');
  assert.deepEqual(roles.get('pre-qa').outputs, []);
  assert.ok(roles.get('blind-qa').tier !== 'small', 'the full review keeps its own tier');
  assert.equal(roles.get('social-manager').access, 'write-work');
  assert.ok(!roles.get('social-manager').skills.includes('publish-assist'), 'the manager does not publish');
  assert.match(roles.get('social-manager').body, /never send, post or pin/);
  assert.match(roles.get('orchestrator').body, /only role that talks to the human/);
  assert.ok(roles.has('analyst') && roles.has('community'), 'nothing was removed');
});

// Every secret shape is built from pieces so the privacy scanner does not read a stand-in as a real one.
test('memory-export: redact blanks each known secret shape', async () => {
  const p = project();
  const { redact } = await load(p, 'scripts/memory-export.mjs');
  const j = (...a) => a.join('');
  const body = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4';
  const cases = {
    'access_token=': j('access_token=', body),
    'refresh_token json': j('{"refresh_token": "', body, '"}'),
    'AWS_SECRET_ACCESS_KEY': j('AWS_SECRET_ACCESS_KEY=', body),
    'ya29': j('token is ya29', '.', body),
    '1// refresh': j('got 1/', '/', body, 'xyz'),
    'github_pat_': j('github_pat', '_', body, body),
    'ghs_': j('ghs', '_', body),
    'AKIA': j('AKIA', 'ABCDEFGHIJKLMNOP'),
    'AIza': j('AIza', 'SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p'),
    'JWT': j('eyJhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTYifQ', '.', 'SflKxwRJSMeKKF2QT4fwpM'),
    'PEM': j('-----BEGIN ', 'PRIVATE KEY-----\nMIIEvQIBADANBgkq\nhkiG9w0BAQEFAASC\n-----END ', 'PRIVATE KEY-----'),
    'PEM RSA': j('-----BEGIN RSA ', 'PRIVATE KEY-----\nMIIEvQIBADANBgkq\n-----END RSA ', 'PRIVATE KEY-----'),
    'url password': j('https://user:', 'hunter2hunter2', '@example.com/x'),
    'url key': j('https://api.example.com/v1?key=', body),
    'Bearer': j('Authorization: Bearer ', body),
  };
  for (const [name, text] of Object.entries(cases)) {
    const out = redact(`before ${text} after`);
    assert.match(out, /\[redacted\]/, name);
    assert.doesNotMatch(out, /A1b2C3d4E5f6|MIIEvQ|hunter2|SflKxw|ABCDEFGHIJKLMNOP|hkiG9w0/, name);
  }
  assert.equal(redact('a normal sentence about tokens and keys'), 'a normal sentence about tokens and keys');
  assert.equal(redact('see https://example.com/a/b'), 'see https://example.com/a/b');
});

test('memory-export: redact stays linear on long runs, so the hook is never cut by a timeout', async () => {
  const p = project();
  const { redact } = await load(p, 'scripts/memory-export.mjs');
  const inputs = {
    'letters': 'a'.repeat(64000),
    'token repeated': 'token'.repeat(16000),
    'token_ repeated': 'token_'.repeat(16000),
    'secret= repeated': 'secret='.repeat(10000),
    'api_key repeated': 'api_key'.repeat(10000),
    'underscores': '_'.repeat(64000),
    'BEGIN without END': ['-----BEGIN ', 'PRIVATE KEY-----'].join('').repeat(3000),
    'urls': '://a'.repeat(20000),
  };
  for (const [name, text] of Object.entries(inputs)) {
    const start = process.hrtime.bigint();
    redact(text);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 1000, `${name}: ${Math.round(ms)} ms`);
  }
  assert.equal(redact('AWS_SECRET_ACCESS_KEY=A1b2C3d4E5f6G7h8'), 'AWS_SECRET_ACCESS_KEY=[redacted]');
});

test('decisions: relative paths, a cd and .. reach the same file, and are blocked', () => {
  const shell = (command) => decisions({ event: 'pre-shell', cwd: dir, command }).decision;
  for (const c of [
    'cd memory && rm decisions.md', 'cd memory && echo x > decisions.md', 'cd memory; mv decisions.md old.md',
    '(cd memory && sed -i s/a/b/ decisions.md)', 'pushd memory; truncate -s 0 decisions.md', 'Set-Location memory; Set-Content decisions.md x',
    'rm ./memory/decisions.md', 'rm memory/../memory/decisions.md', 'rm memory//decisions.md', 'cd templates && rm ../memory/decisions.md',
    `rm ${join(dir, 'memory', 'decisions.md').split(String.fromCharCode(92)).join('/')}`,
  ]) assert.equal(shell(c), 'block', c);
  for (const p of ['memory/../memory/decisions.md', './memory/decisions.md', join(dir, 'memory', 'decisions.md')]) {
    assert.equal(decisions(write({ paths: [p], content: 'gone' })).decision, 'block', p);
    assert.equal(decisions(write({ paths: [p], deletes: true })).decision, 'block', p);
  }
  const moved = '*** Begin Patch\n*** Update File: notes.md\n*** Move to: memory/decisions.md\n+x\n*** End Patch';
  assert.equal(decisions(write({ paths: ['notes.md'], patch: moved })).decision, 'block');
});

test('decisions: only memory/decisions.md is guarded, not other files with that name', () => {
  const shell = (command) => decisions({ event: 'pre-shell', cwd: dir, command }).decision;
  for (const c of [
    'rm templates/memory/decisions.md', 'echo x > evals/cases/decisions.md', 'rm decisions.md', 'cd templates && rm decisions.md',
    'cd memory && echo x >> decisions.md', 'cd memory && cat decisions.md', 'rm other/memory/decisions.md',
  ]) assert.equal(shell(c), 'allow', c);
  mkdirSync(join(dir, 'evals', 'cases'), { recursive: true });
  writeFileSync(join(dir, 'evals', 'cases', 'decisions.md'), 'old\n');
  assert.equal(decisions({ event: 'pre-write', cwd: dir, paths: ['evals/cases/decisions.md'], content: 'new\n' }).decision, 'allow');
  assert.equal(decisions({ event: 'pre-write', cwd: dir, paths: ['evals/cases/decisions.md'], deletes: true }).decision, 'allow');
});

test('decisions: changing the middle of an old line is blocked, adding after it is not', () => {
  const edit = (old, text) => decisions(write({ edits: [{ old, new: text }] })).decision;
  assert.equal(edit('three', 'three or four'), 'block', 'text inserted inside the line');
  assert.equal(edit('- 2026-01-05', '- 2026-01-05 (draft)'), 'block', 'text inserted before the end');
  assert.equal(edit('2026-01-05', '2027-01-05'), 'block', 'a date changed');
  assert.equal(edit('a day\n', 'a day\n- 2026-02-01 - human - note\n'), 'allow');
  assert.equal(edit('a day', 'a day - replaced by 2026-02-01'), 'allow', 'text after the line');
  assert.equal(decisions(write({ edits: [{ old: 'three', new: 'five' }, { old: 'voice', new: 'voice, again' }] })).decision, 'block');
  assert.equal(decisions(write({ edits: [{ new: 'x' }] })).decision, 'block');
});

test('decisions: a patch that moves the file away is blocked too', () => {
  const away = '*** Begin Patch\n*** Update File: memory/decisions.md\n*** Move to: elsewhere.md\n+x\n*** End Patch';
  assert.equal(decisions(write({ patch: away })).decision, 'block');
  const other = '*** Begin Patch\n*** Update File: a.md\n*** Move to: b.md\n+x\n*** End Patch';
  assert.equal(decisions(write({ paths: ['a.md'], patch: other })).decision, 'allow');
});
