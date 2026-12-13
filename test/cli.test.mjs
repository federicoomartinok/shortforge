import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { frontmatter } from '../cli/lib/source.mjs';
import { check as protect } from '../hooks/protect-files.mjs';
import { needsFfmpeg } from '../scripts/needs-ffmpeg.mjs';

const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
const root = fileURLToPath(new URL('..', import.meta.url));
const project = () => mkdtempSync(join(tmpdir(), 'sf-cli-'));
const run = (dir, ...args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
const ok = (result) => assert.equal(result.status, 0, result.stdout + result.stderr);
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');

test('init then sync produces valid files for every tool', () => {
  const dir = project();
  ok(run(dir, 'init'));
  ok(run(dir, 'sync', '--tool', 'all'));
  ok(run(dir, 'sync', '--all', '--check'));
  ok(run(dir, 'doctor'));

  for (const folder of ['.claude/agents', '.gemini/agents', '.agents/agents']) {
    const files = readdirSync(join(dir, folder));
    assert.equal(files.length, 9, folder);
    for (const file of files) {
      const { data } = frontmatter(read(dir, `${folder}/${file}`), file);
      assert.equal(`${data.name}.md`, file);
      assert.ok(data.description);
    }
  }
  // Read-only and read-web roles get no write tools.
  for (const role of ['analyst', 'blind-qa', 'researcher', 'reviewer']) {
    assert.doesNotMatch(frontmatter(read(dir, `.claude/agents/${role}.md`), role).data.tools, /Write|Edit|Bash/);
    assert.match(read(dir, `.codex/agents/${role}.toml`), /sandbox_mode = "read-only"/);
    assert.ok(!frontmatter(read(dir, `.gemini/agents/${role}.md`), role).data.tools.includes('write_file'));
  }
  const data = (path) => frontmatter(read(dir, path), path).data;
  for (const role of ['analyst', 'blind-qa', 'researcher', 'reviewer']) {
    assert.equal(data(`.cursor/agents/${role}.md`).readonly, true);
    const { mode, permission } = data(`.opencode/agents/${role}.md`);
    assert.deepEqual([mode, permission.edit, permission.bash], ['subagent', 'deny', 'deny']);
    assert.doesNotMatch(String(data(`.devin/agents/${role}.md`)['allowed-tools']), /write|edit|exec/);
    assert.doesNotMatch(String(data(`.github/agents/${role}.agent.md`).tools), /edit|execute/);
  }
  assert.equal(data('.cursor/agents/scriptwriter.md').readonly, false);
  assert.equal(data('.opencode/agents/scriptwriter.md').permission.edit, undefined);
  assert.equal(data('.opencode/agents/researcher.md').permission.webfetch, undefined);
  assert.ok(data('.devin/agents/scriptwriter.md')['allowed-tools'].includes('exec'));
  assert.ok(data('.github/agents/scriptwriter.agent.md').tools.includes('execute'));
  // Minimal tools: only the read-web role gets web tools, and a tool list leaves
  // out every MCP server, whose definitions would cost tokens on each call.
  for (const role of ['analyst', 'blind-qa', 'community', 'orchestrator', 'reviewer', 'scriptwriter']) {
    assert.doesNotMatch(data(`.claude/agents/${role}.md`).tools, /Web|mcp/);
    assert.ok(!data(`.gemini/agents/${role}.md`).tools.includes('web_fetch'));
    assert.ok(!data(`.devin/agents/${role}.md`)['allowed-tools'].includes('webfetch'));
    assert.ok(!data(`.github/agents/${role}.agent.md`).tools.includes('web'));
    assert.equal(data(`.opencode/agents/${role}.md`).permission.webfetch, 'deny');
  }
  assert.match(data('.claude/agents/researcher.md').tools, /WebFetch/);
  // These tools read AGENTS.md and .agents/skills/ natively: nothing is copied.
  for (const path of ['.cursor/rules', '.cursor/skills', '.cursor/mcp.json', '.opencode/skills', '.devin/skills', '.devin/mcp_config.json', '.github/skills', '.github/copilot-instructions.md', 'opencode.json']) {
    assert.ok(!existsSync(join(dir, path)), path);
  }

  assert.equal(readdirSync(join(dir, '.claude/skills')).length, 8);
  assert.equal(frontmatter(read(dir, '.claude/skills/research/SKILL.md'), 'research').data.name, 'research');
  assert.ok(JSON.parse(read(dir, '.claude/settings.json')).hooks.PreToolUse);
  assert.ok(JSON.parse(read(dir, '.codex/hooks.json')).hooks.PreToolUse);
  assert.deepEqual(JSON.parse(read(dir, '.gemini/settings.json')).context.fileName, ['AGENTS.md']);

  // Every generated agent and settings file is protected by the hook.
  for (const path of [
    '.claude/settings.json', '.claude/agents/researcher.md', '.claude/skills/script/SKILL.md',
    '.codex/hooks.json', '.codex/agents/researcher.toml', '.gemini/settings.json', '.gemini/agents/researcher.md',
    '.cursor/hooks.json', '.opencode/plugins/shortforge.js', '.devin/hooks.v1.json', '.github/hooks/shortforge.json',
    ...['analyst', 'blind-qa', 'community', 'orchestrator', 'researcher', 'reviewer', 'scriptwriter'].flatMap((role) => [
      `.cursor/agents/${role}.md`, `.opencode/agents/${role}.md`, `.devin/agents/${role}.md`, `.github/agents/${role}.agent.md`,
    ]),
  ]) {
    assert.equal(protect({ event: 'pre-write', cwd: dir, paths: [path] }).decision, 'block', path);
  }
  rmSync(dir, { recursive: true, force: true });
});

test('generated hook commands block and allow, from a subdirectory too', () => {
  const dir = project();
  ok(run(dir, 'init', '--tool', 'claude,codex,gemini'));
  const sub = join(dir, 'work', 'x');
  mkdirSync(sub);
  const hooks = {
    claude: JSON.parse(read(dir, '.claude/settings.json')).hooks.PreToolUse,
    codex: JSON.parse(read(dir, '.codex/hooks.json')).hooks.PreToolUse,
    gemini: JSON.parse(read(dir, '.gemini/settings.json')).hooks.BeforeTool,
  };
  for (const [tool, [{ hooks: [{ command }] }]] of Object.entries(hooks)) {
    const call = (line) => spawnSync(command, {
      shell: true,
      cwd: sub,
      input: JSON.stringify({ tool_name: tool === 'gemini' ? 'run_shell_command' : 'Bash', tool_input: { command: line } }),
      encoding: 'utf8',
    });
    const blocked = call('ffplay a.mp4');
    const denies = (r) => (tool === 'claude' ? r.stdout.includes('"permissionDecision":"deny"') : r.status === 2);
    assert.ok(denies(blocked), `${tool}: ${blocked.stderr}`);
    const allowed = call('ls');
    assert.deepEqual([allowed.status, denies(allowed)], [0, false], tool);
  }
  rmSync(dir, { recursive: true, force: true });
});

test('sync keeps user files, detects drift, removes stale output and applies models', () => {
  const dir = project();
  mkdirSync(join(dir, '.claude'), { recursive: true });
  writeFileSync(join(dir, '.claude/settings.json'), '{"mine":true}');
  writeFileSync(join(dir, 'AGENTS.md'), 'my rules\n');
  ok(run(dir, 'init'));
  assert.equal(read(dir, 'AGENTS.md'), 'my rules\n');
  const first = run(dir, 'sync', '--tool', 'claude');
  assert.equal(first.status, 1);
  assert.match(first.stdout, /kept\s+\.claude\/settings\.json/);
  assert.equal(read(dir, '.claude/settings.json'), '{"mine":true}');
  rmSync(join(dir, '.claude/settings.json'));

  writeFileSync(join(dir, 'shortforge.config.yaml'), 'models:\n  claude: { large: my-model }\n');
  assert.equal(run(dir, 'sync', '--tool', 'claude', '--check').status, 1);
  ok(run(dir, 'sync', '--tool', 'claude'));
  assert.match(read(dir, '.claude/agents/scriptwriter.md'), /^model: my-model$/m);

  rmSync(join(dir, 'roles/blind-qa.md'));
  ok(run(dir, 'sync', '--tool', 'claude'));
  assert.ok(!existsSync(join(dir, '.claude/agents/blind-qa.md')));
  rmSync(dir, { recursive: true, force: true });
});

test('repository source is valid: portable skills, roles, short AGENTS.md', () => {
  ok(run(root, 'doctor'));
  assert.ok(read(root, 'AGENTS.md').split('\n').length < 200);
  assert.equal(read(root, 'CLAUDE.md').trim(), '@AGENTS.md');
  assert.ok(parse(read(root, 'shortforge.config.example.yaml')).models.claude);
});

test('check, status, estado and eval run from the command line', needsFfmpeg, () => {
  ok(run(root, 'check', '--dir', 'examples/demo-channel'));
  for (const name of ['status', 'estado']) {
    assert.match(run(root, name, '--dir', 'examples/demo-channel').stdout, /venus-day\s+scripted/);
  }
  ok(run(root, 'eval', '--offline'));
  assert.equal(run(root, 'sync', '--tool', 'nope').status, 1);
});

test('sync refuses a new tool when the project hooks are older than its adapter', () => {
  const dir = project();
  ok(run(dir, 'init'));
  writeFileSync(join(dir, 'hooks', 'run.mjs'), '// an older runner\n');
  // A second "init" adds a missing opencode.mjs next to the old run.mjs.
  ok(run(dir, 'init'));
  for (const tool of ['cursor', 'opencode', 'devin', 'copilot']) {
    const result = run(dir, 'sync', '--tool', tool);
    assert.equal(result.status, 1, tool);
    assert.match(result.stderr, /differs from this version/);
  }
  ok(run(dir, 'sync', '--tool', 'claude'));
  copyFileSync(fileURLToPath(new URL('../hooks/run.mjs', import.meta.url)), join(dir, 'hooks', 'run.mjs'));
  ok(run(dir, 'sync', '--tool', 'cursor,opencode,devin,copilot'));
  rmSync(join(dir, 'hooks', 'opencode.mjs'));
  assert.equal(run(dir, 'sync', '--tool', 'opencode').status, 1);
  rmSync(dir, { recursive: true, force: true });
});
