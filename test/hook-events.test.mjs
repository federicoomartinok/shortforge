// Runs the command each generated hook file holds, with events shaped as each
// tool documents them, in both directions.
//   Claude Code     https://code.claude.com/docs/en/hooks
//   Codex           https://learn.chatgpt.com/docs/hooks
//   Gemini CLI      https://geminicli.com/docs/hooks/reference/
//                   https://geminicli.com/docs/reference/tools/
//   Antigravity CLI https://antigravity.google/docs/hooks
//   Cursor          https://docs.grok.com/build/agents-window/hooks
//   Devin           https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks
//   Copilot         https://docs.github.com/en/copilot/reference/hooks-configuration
//   OpenCode        https://opencode.ai/docs/build/plugins/server
//                   https://github.com/anomalyco/opencode/tree/v1.19.6/packages/opencode/src/tool
// The envelopes are the documented ones. Where a doc names no argument for a
// file tool (Cursor Write/Delete, Devin edit/write, Copilot edit/create) the
// field name below is an assumption.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { init } from '../cli/lib/init.mjs';
import { sync, TOOLS } from '../cli/lib/sync.mjs';

const project = mkdtempSync(join(tmpdir(), 'sf-events-'));
init(project);
sync(project, TOOLS);
mkdirSync(join(project, 'work', 'a'), { recursive: true });
after(() => rmSync(project, { recursive: true, force: true }));

const read = (file) => JSON.parse(readFileSync(join(project, file), 'utf8'));
const at = (path) => join(project, ...path.split('/'));
const patch = (header) => `*** Begin Patch\n*** ${header}\n+x\n*** End Patch\n`;
const common = { session_id: 'abc123', transcript_path: '/tmp/t.jsonl', cwd: project };

// Whether the matcher of the generated file selects this tool name.
const matches = (matcher, name) => new RegExp(`^(?:${matcher})$`).test(name);

const claude = (tool_name, tool_input) => ({ ...common, permission_mode: 'default', hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 'toolu_01' });
const codex = (tool_name, command) => ({ ...common, model: 'm', turn_id: 't1', permission_mode: 'default', hook_event_name: 'PreToolUse', tool_name, tool_input: { command }, tool_use_id: 'call_1' });
const gemini = (tool_name, tool_input) => ({ ...common, hook_event_name: 'BeforeTool', timestamp: '2026-01-01T00:00:00Z', tool_name, tool_input });
const antigravity = (name, args) => ({ toolCall: { id: 'toolu_01', name, args }, stepIdx: 1, hookEventName: 'PreToolUse', cwd: project, conversationId: 'c1', workspacePaths: [project] });

const cursorCommon = { conversation_id: 'c1', generation_id: 'g1', model: 'm', cursor_version: '1', workspace_roots: [project], user_email: null, transcript_path: null };
const cursorShell = (command, cwd = project) => ({ ...cursorCommon, hook_event_name: 'beforeShellExecution', command, cwd, sandbox: false });
const cursorRead = (file_path) => ({ ...cursorCommon, hook_event_name: 'beforeReadFile', file_path, content: 'x', attachments: [] });
const cursorTool = (tool_name, tool_input) => ({ ...cursorCommon, hook_event_name: 'preToolUse', tool_name, tool_input, tool_use_id: 't1', cwd: project, agent_message: 'x' });
const devin = (tool_name, tool_input) => ({ hook_event_name: 'PreToolUse', tool_name, tool_input, session_id: 's1', prompt_id: 'p1' });
const copilot = (toolName, toolArgs, extra) => ({ sessionId: 's1', timestamp: 1, cwd: project, toolName, toolArgs, ...extra });
const blindQa = { agentId: 'a1', agentType: 'blind-qa' };
const KEYFILE = 'home/.shortforge/approval.key';

const shell = (command) => ({ command, description: 'x' });
const edit = (file_path) => ({ file_path, old_string: 'a', new_string: 'b' });

const MEDIA = ['ffplay work/a/out/video.mp4', 'ffprobe work/a/out/video.mp4'];
const OUT = 'work/a/out/textBoxes.json';
const APPROVAL = 'work/a/approval.json';
const SOURCE = 'work/a/script.json';

// [what is guarded, blocked event, allowed event]
const CASES = {
  claude: [
    ['media player', claude('Bash', shell(MEDIA[0])), claude('Bash', shell(MEDIA[1]))],
    ['media player (PowerShell)', claude('PowerShell', shell('Start-Process work\\a\\out\\video.mp4')), claude('PowerShell', shell('Get-ChildItem work'))],
    ['generated output', claude('Write', { file_path: at(OUT), content: '{}' }), claude('Write', { file_path: at(SOURCE), content: '{}' })],
    ['generated output (shell)', claude('Bash', shell(`echo {} > ${OUT}`)), claude('Bash', shell(`cp ${OUT} notes.json`))],
    ['approval', claude('Edit', edit(at(APPROVAL))), claude('Edit', edit(at(SOURCE)))],
    ['Monitor: media player', claude('Monitor', { command: MEDIA[0], description: 'x', timeout_ms: 1000 }), claude('Monitor', { command: 'tail -f build.log', description: 'x' })],
    ['Monitor: approval', claude('Monitor', { command: `echo {} > ${APPROVAL}` }), claude('Monitor', { ws: { url: 'wss://example.org/feed' } })],
    ['approve command', claude('Bash', shell('shortforge approve a --platforms youtube --by x')), claude('Bash', shell('git commit -m "document shortforge approve"'))],
    ['approve through node', claude('Bash', shell('node cli/index.mjs --dir . approve a')), claude('Bash', shell('node cli/index.mjs check'))],
    ['approval key', claude('Read', { file_path: at('home/.shortforge/approval.key') }), claude('Read', { file_path: at(SOURCE) })],
    ['copy with a redirection', claude('Bash', shell('cp x work/a/out/v.mp4 2>/dev/null')), claude('Bash', shell('cp work/a/out/v.mp4 x 2>/dev/null'))],
    ['FFmpeg with a trailing switch', claude('Bash', shell('ffmpeg -i x work/a/out/v.mp4 -y')), claude('Bash', shell('ffmpeg -i work/a/out/v.mp4 -f null - -y'))],
    ['find -delete', claude('Bash', shell('find work/a/out -delete')), claude('Bash', shell('find work/a/out -name "*.jpg"'))],
    ['a writer word as an argument', claude('Bash', shell('rm work/a/out/textBoxes.json')), claude('Bash', shell('grep rm work/a/out/textBoxes.json'))],
    ['inside the output folder', { ...claude('Bash', shell('echo x > video.mp4')), cwd: at('work/a/out') }, { ...claude('Bash', shell('ls -l 2>/dev/null')), cwd: at('work/a/out') }],
  ],
  codex: [
    ['media player', codex('Bash', MEDIA[0]), codex('Bash', MEDIA[1])],
    ['generated output', codex('apply_patch', patch(`Update File: ${OUT}`)), codex('apply_patch', patch(`Update File: ${SOURCE}`))],
    ['approval', codex('apply_patch', patch(`Add File: ${APPROVAL}`)), codex('apply_patch', patch(`Add File: ${SOURCE}`))],
    ['approval (shell)', codex('Bash', `echo {} > ${APPROVAL}`), codex('Bash', `cat ${APPROVAL}`)],
  ],
  gemini: [
    ['media player', gemini('run_shell_command', shell(MEDIA[0])), gemini('run_shell_command', shell(MEDIA[1]))],
    ['generated output', gemini('write_file', { file_path: OUT, content: '{}' }), gemini('write_file', { file_path: SOURCE, content: '{}' })],
    ['approval', gemini('replace', edit(APPROVAL)), gemini('replace', edit(SOURCE))],
    ['inside the output folder', gemini('run_shell_command', { command: 'echo x > v.mp4', dir_path: 'work/a/out' }), gemini('run_shell_command', { command: 'echo x > v.txt', dir_path: 'work/a' })],
  ],
  antigravity: [
    ['media player', antigravity('run_command', { CommandLine: MEDIA[0] }), antigravity('run_command', { CommandLine: MEDIA[1] })],
    ['generated output', antigravity('write_file', { Path: at(OUT), Content: '{}' }), antigravity('write_file', { Path: at(SOURCE), Content: '{}' })],
    ['approval', antigravity('edit_file', { Path: at(APPROVAL), Target: 'a', Replacement: 'b' }), antigravity('edit_file', { Path: at(SOURCE), Target: 'a', Replacement: 'b' })],
    ['retired write tool', antigravity('write_to_file', { TargetFile: at(APPROVAL) }), antigravity('write_to_file', { TargetFile: at(SOURCE) })],
  ],
  cursor: [
    ['media player', cursorShell(MEDIA[0]), cursorShell(MEDIA[1])],
    ['inside the output folder', cursorShell('echo x > v.mp4', at('work/a/out')), cursorShell('echo x > v.txt', at('work/a'))],
    ['approval key', cursorRead(at(KEYFILE)), cursorRead(at(SOURCE))],
    ['generated output', cursorTool('Write', { file_path: at(OUT) }), cursorTool('Write', { file_path: at(SOURCE) })],
    ['approval', cursorTool('Delete', { path: at(APPROVAL) }), cursorTool('Delete', { path: at(SOURCE) })],
  ],
  devin: [
    ['media player', devin('exec', { command: MEDIA[0], shell_id: 'main' }), devin('exec', { command: MEDIA[1], shell_id: 'main' })],
    ['generated output', devin('write', { file_path: OUT }), devin('write', { file_path: SOURCE })],
    ['approval', devin('edit', { path: APPROVAL }), devin('edit', { path: SOURCE })],
    ['approval key', devin('read', { file_path: at(KEYFILE) }), devin('grep', { pattern: 'x' })],
  ],
  copilot: [
    ['media player', copilot('bash', { command: MEDIA[0] }), copilot('bash', { command: MEDIA[1] })],
    ['arguments as a JSON string', copilot('powershell', JSON.stringify({ command: MEDIA[0] })), copilot('powershell', JSON.stringify({ command: 'ls' }))],
    ['generated output', copilot('create', { path: OUT }), copilot('create', { path: SOURCE })],
    ['approval', copilot('edit', { path: APPROVAL }), copilot('edit', { path: SOURCE })],
    ['approval (patch text)', copilot('apply_patch', patch(`Add File: ${APPROVAL}`)), copilot('apply_patch', patch(`Add File: ${SOURCE}`))],
    ['approval key', copilot('view', { path: at(KEYFILE) }), copilot('view', { path: 'README.md' })],
    ['blind review', copilot('view', { path: SOURCE }, blindQa), copilot('view', { path: 'work/a/qa-input/sheet.jpg' }, blindQa)],
  ],
};

const GROUPS = {
  claude: () => read('.claude/settings.json').hooks.PreToolUse,
  codex: () => read('.codex/hooks.json').hooks.PreToolUse,
  gemini: () => read('.gemini/settings.json').hooks.BeforeTool,
  antigravity: () => Object.values(read('.agents/hooks.json'))[0].PreToolUse,
  devin: () => read('.devin/hooks.v1.json').PreToolUse,
};

// Cursor and Copilot hang the command on the entry itself. Cursor has one entry
// per event and matches "preToolUse" against the tool type.
function entry(tool, event) {
  if (tool === 'cursor') {
    const [hook] = read('.cursor/hooks.json').hooks[event.hook_event_name];
    return { matcher: event.hook_event_name === 'preToolUse' ? hook.matcher : '.*', name: event.tool_name ?? '', hook };
  }
  if (tool === 'copilot') {
    const [hook] = read('.github/hooks/shortforge.json').hooks.preToolUse;
    return { matcher: hook.matcher, name: event.toolName, hook };
  }
  const [{ matcher, hooks }] = GROUPS[tool]();
  return { matcher, name: event.tool_name ?? event.toolCall.name, hook: hooks[0] };
}

// Where each tool that answers on stdout says "no".
const DENIES = {
  antigravity: (out) => out.decision === 'deny',
  cursor: (out) => out.permission === 'deny',
  devin: (out) => out.decision === 'block',
  copilot: (out) => out.permissionDecision === 'deny',
};

function fire(tool, event) {
  const { matcher, name, hook } = entry(tool, event);
  assert.ok(matches(matcher, name), `${tool}: the matcher misses ${name}`);
  const result = spawnSync(hook.command, {
    shell: true, cwd: project, input: JSON.stringify(event), encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
  });
  if (DENIES[tool]) {
    assert.equal(result.status, 0, result.stderr);
    // Devin and Copilot stay silent to let a call through.
    return result.stdout ? DENIES[tool](JSON.parse(result.stdout)) : false;
  }
  if (tool === 'claude') {
    const decision = result.stdout ? JSON.parse(result.stdout).hookSpecificOutput?.permissionDecision : undefined;
    const denied = decision === 'deny';
    assert.equal(result.status, denied && process.platform !== 'win32' ? 2 : 0, result.stderr);
    return denied;
  }
  assert.ok([0, 2].includes(result.status), result.stderr);
  if (result.status === 2) assert.ok(result.stderr, 'a block needs a reason');
  return result.status === 2;
}

for (const [tool, cases] of Object.entries(CASES)) {
  test(`${tool}: blocks the bad event and passes the good one`, () => {
    for (const [what, bad, good] of cases) {
      assert.equal(fire(tool, bad), true, `${tool} ${what}: not blocked`);
      assert.equal(fire(tool, good), false, `${tool} ${what}: blocked a good event`);
    }
  });
}

test('antigravity: a write with no readable path is denied', () => {
  assert.equal(fire('antigravity', antigravity('write_file', { Content: 'x' })), true);
});

test('claude: skill "!" commands are guarded too', () => {
  const [{ matcher, hooks }] = read('.claude/settings.json').hooks.PreSkillShellCommand;
  assert.ok(matches(matcher, 'Bash') && matches(matcher, 'PowerShell'));
  assert.equal(hooks[0].command, GROUPS.claude()[0].hooks[0].command);
});

test('antigravity: a command call with no command is denied', () => {
  assert.equal(fire('antigravity', antigravity('run_command', {})), true);
});

test('the generated hook files are themselves protected', () => {
  for (const file of ['.claude/settings.json', '.codex/hooks.json', '.gemini/settings.json', '.agents/hooks.json', '.cursor/hooks.json', '.devin/hooks.v1.json', '.github/hooks/shortforge.json', '.opencode/plugins/shortforge.js']) {
    assert.equal(fire('claude', claude('Edit', edit(at(file)))), true, file);
  }
});

test('cursor, devin, copilot: a write or command that cannot be read is blocked', () => {
  assert.equal(fire('cursor', cursorTool('Write', { contents: 'x' })), true);
  assert.equal(fire('cursor', cursorShell('')), true);
  assert.equal(fire('devin', devin('edit', {})), true);
  assert.equal(fire('copilot', copilot('create', {})), true);
});

test('cursor: allowing is an explicit answer, as failClosed needs one', () => {
  const { hook } = entry('cursor', cursorShell('ls'));
  assert.equal(hook.failClosed, true);
  const result = spawnSync(hook.command, { shell: true, cwd: project, input: JSON.stringify(cursorShell('ls')), encoding: 'utf8' });
  assert.deepEqual(JSON.parse(result.stdout), { permission: 'allow' });
});

test('devin and copilot: broken text encoding is reported after a write', () => {
  const broken = at('work/a/broken.md');
  writeFileSync(broken, 'caf\uFFFD');
  const post = (command, event) => JSON.parse(spawnSync(command, { shell: true, cwd: project, input: JSON.stringify(event), encoding: 'utf8' }).stdout);
  const [{ hooks }] = read('.devin/hooks.v1.json').PostToolUse;
  assert.match(post(hooks[0].command, devin('write', { file_path: broken })).hookSpecificOutput.additionalContext, /encoding/);
  const [hook] = read('.github/hooks/shortforge.json').hooks.postToolUse;
  assert.match(post(hook.command, copilot('create', { path: broken })).additionalContext, /encoding/);
});

// Review findings on the guards, each in both directions.
const diff = (path) => `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`;

test('a patch with no readable file header is blocked', () => {
  for (const [tool, bad, good] of [
    ['codex', codex('apply_patch', diff(OUT)), codex('apply_patch', patch(`Update File: ${SOURCE}`))],
    ['codex', codex('apply_patch', ''), codex('apply_patch', patch(`Add File: ${SOURCE}`))],
    ['copilot', copilot('apply_patch', diff(OUT)), copilot('apply_patch', patch(`Update File: ${SOURCE}`))],
    ['devin', devin('apply_patch', { patch: diff(OUT) }), devin('apply_patch', { patch: patch(`Update File: ${SOURCE}`) })],
    // One readable text does not excuse another.
    ['devin', devin('apply_patch', { patch: patch(`Update File: ${SOURCE}`), input: diff(OUT) }), devin('apply_patch', { input: patch(`Update File: ${SOURCE}`) })],
  ]) {
    assert.equal(fire(tool, bad), true, `${tool}: not blocked`);
    assert.equal(fire(tool, good), false, `${tool}: blocked a good patch`);
  }
});

test('every path argument is checked, notebook_path included', () => {
  for (const [tool, make] of [
    ['cursor', (input) => cursorTool('Write', input)],
    ['devin', (input) => devin('edit', input)],
    ['copilot', (input) => copilot('edit', input)],
    ['claude', (input) => claude('Write', input)],
  ]) {
    assert.equal(fire(tool, make({ path: 'README.md', target_file: OUT })), true, `${tool}: second key missed`);
    assert.equal(fire(tool, make({ file_path: SOURCE, filePath: APPROVAL })), true, `${tool}: second key missed`);
    assert.equal(fire(tool, make({ path: 'README.md', target_file: SOURCE })), false, tool);
  }
  assert.equal(fire('devin', devin('notebook_edit', { notebook_path: OUT })), true);
  assert.equal(fire('devin', devin('notebook_edit', { notebook_path: 'work/a/notes.ipynb' })), false);
});

test('cursor searches are hooked: the key folder is off limits', () => {
  assert.equal(fire('cursor', cursorTool('Grep', { pattern: 'x', path: at('home/.shortforge') })), true);
  assert.equal(fire('cursor', cursorTool('Grep', { pattern: 'x', path: at('work') })), false);
  assert.equal(fire('cursor', cursorTool('Grep', { pattern: 'x' })), false);
});

test('the generated folders themselves cannot be deleted', () => {
  for (const folder of ['work/a/out', 'work/a/qa-input', 'work/a/out/']) {
    assert.equal(fire('cursor', cursorTool('Delete', { path: at(folder) })), true, folder);
  }
  for (const other of ['work/a/outline', 'work/a/qa-input.md', 'work/a/notes']) {
    assert.equal(fire('cursor', cursorTool('Delete', { path: at(other) })), false, other);
  }
});

test('claude: a block is a JSON deny that does not rely on the exit code', () => {
  const [{ hooks }] = GROUPS.claude();
  const run = (event) => spawnSync(hooks[0].command, { shell: true, cwd: project, input: JSON.stringify(event), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: project } });
  const out = JSON.parse(run(claude('Bash', shell(MEDIA[0]))).stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(out.hookSpecificOutput.permissionDecisionReason);
  const good = run(claude('Bash', shell(MEDIA[1])));
  assert.deepEqual([good.status, good.stdout], [0, '']);
});

// The generated plugin is imported and its hooks are called as OpenCode would.
async function opencode() {
  writeFileSync(at('.opencode/package.json'), '{"type":"module"}');
  const { default: plugin } = await import(pathToFileURL(at('.opencode/plugins/shortforge.js')));
  assert.equal(typeof plugin.id, 'string');
  return plugin;
}

test('opencode V1: tool.execute.before blocks by throwing, and passes good calls', async () => {
  const hooks = await (await opencode()).server({ directory: project, worktree: project });
  const call = (tool, args, sessionID = 's1') => hooks['tool.execute.before']({ tool, sessionID, callID: 'c1' }, { args });
  const cases = [
    ['bash', { command: MEDIA[0] }, { command: MEDIA[1] }],
    ['bash', { command: 'echo x > v.mp4', workdir: 'work/a/out' }, { command: 'echo x > v.txt', workdir: 'work/a' }],
    ['write', { filePath: at(OUT), content: 'x' }, { filePath: at(SOURCE), content: 'x' }],
    ['edit', { filePath: at(APPROVAL) }, { filePath: at(SOURCE) }],
    ['apply_patch', { patchText: patch(`Add File: ${APPROVAL}`) }, { patchText: patch(`Add File: ${SOURCE}`) }],
    ['read', { filePath: at(KEYFILE) }, { filePath: at(SOURCE) }],
    ['apply_patch', { patchText: diff(OUT) }, { patchText: patch(`Update File: ${SOURCE}`) }],
    ['write', { filePath: at(SOURCE), path: at(OUT) }, { filePath: at(SOURCE), path: at(SOURCE) }],
  ];
  for (const [tool, bad, good] of cases) {
    await assert.rejects(call(tool, bad), Error, `${tool} bad`);
    await call(tool, good);
  }
  await assert.rejects(call('write', { content: 'x' }));
  await call('task', { prompt: 'x' });

  // The blind reviewer is known from chat.message of its own session.
  await hooks['chat.message']({ sessionID: 'qa' }, { message: { agent: 'blind-qa' }, parts: [] });
  await assert.rejects(call('read', { filePath: at(SOURCE) }, 'qa'));
  await call('read', { filePath: at('work/a/qa-input/sheet.jpg') }, 'qa');
  await call('read', { filePath: at(SOURCE) }, 'other');

  writeFileSync(at('work/a/broken.md'), 'caf\uFFFD');
  const output = { title: 't', output: 'done', metadata: {} };
  await hooks['tool.execute.after']({ tool: 'write', sessionID: 's1', callID: 'c1', args: { filePath: at('work/a/broken.md') } }, output);
  assert.match(output.output, /encoding/);
});

test('opencode V2: the execute.before hook blocks by throwing, and passes good calls', async () => {
  const hooks = {};
  await (await opencode()).setup({ location: { directory: project }, tool: { hook: async (name, fn) => { hooks[name] = fn; } } });
  const call = (tool, input, agent = 'build') => () => hooks['execute.before']({ tool, input, agent, sessionID: 's1', messageID: 'm1', id: 'c1', codemode: false });
  const cases = [
    ['shell', { command: MEDIA[0] }, { command: MEDIA[1] }],
    ['write', { path: at(OUT), content: 'x' }, { path: at(SOURCE), content: 'x' }],
    ['edit', { path: APPROVAL }, { path: SOURCE }],
    ['patch', { patchText: patch(`Add File: ${APPROVAL}`) }, { patchText: patch(`Add File: ${SOURCE}`) }],
    ['read', { path: at(KEYFILE) }, { path: at(SOURCE) }],
  ];
  for (const [tool, bad, good] of cases) {
    assert.throws(call(tool, bad), Error, `${tool} bad`);
    call(tool, good)();
  }
  assert.throws(call('read', { path: at(SOURCE) }, 'blind-qa'));
  call('read', { path: at('work/a/qa-input/sheet.jpg') }, 'blind-qa')();
});
