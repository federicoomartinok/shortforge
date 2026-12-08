// Runs the command each generated hook file holds, with events shaped as each
// tool documents them, in both directions.
//   Claude Code     https://code.claude.com/docs/en/hooks
//   Codex           https://learn.chatgpt.com/docs/hooks
//   Gemini CLI      https://geminicli.com/docs/hooks/reference/
//                   https://geminicli.com/docs/reference/tools/
//   Antigravity CLI https://antigravity.google/docs/hooks
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
};

const GROUPS = {
  claude: () => read('.claude/settings.json').hooks.PreToolUse,
  codex: () => read('.codex/hooks.json').hooks.PreToolUse,
  gemini: () => read('.gemini/settings.json').hooks.BeforeTool,
  antigravity: () => Object.values(read('.agents/hooks.json'))[0].PreToolUse,
};

function fire(tool, event) {
  const [{ matcher, hooks }] = GROUPS[tool]();
  const name = event.tool_name ?? event.toolCall.name;
  assert.ok(matches(matcher, name), `${tool}: the matcher misses ${name}`);
  const result = spawnSync(hooks[0].command, {
    shell: true, cwd: project, input: JSON.stringify(event), encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
  });
  if (tool === 'antigravity') {
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).decision === 'deny';
  }
  assert.ok([0, 2].includes(result.status), result.stderr);
  if (result.status === 2) assert.ok(result.stderr, 'a block needs a reason');
  return result.status === 2;
}

for (const [tool, cases] of Object.entries(CASES)) {
  test(`${tool}: blocks the bad event and passes the good one`, () => {
    // cmd.exe cannot expand Claude's variable, so give it the expanded command.
    const original = GROUPS[tool];
    if (tool === 'claude' && process.platform === 'win32') {
      GROUPS[tool] = () => {
        const groups = original();
        const hook = groups[0].hooks[0];
        hook.command = hook.command.replace('${CLAUDE_PROJECT_DIR}', () => project);
        return groups;
      };
    }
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
  assert.equal(hooks[0].command, GROUPS.claude()[0].hooks[0].command.replace(project, '${CLAUDE_PROJECT_DIR}'));
});

test('antigravity: a command call with no command is denied', () => {
  assert.equal(fire('antigravity', antigravity('run_command', {})), true);
});

test('the generated hook files are themselves protected', () => {
  for (const file of ['.claude/settings.json', '.codex/hooks.json', '.gemini/settings.json', '.agents/hooks.json']) {
    assert.equal(fire('claude', claude('Edit', edit(at(file)))), true, file);
  }
});
