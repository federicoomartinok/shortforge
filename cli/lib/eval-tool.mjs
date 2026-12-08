// Skeleton of "eval --tool": runs one skill inside an agent CLI, without a
// prompt for input, then judges the artifact by properties, not exact text. It
// spends the user's own account, so CI never runs it.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from './check.mjs';
import { init } from './init.mjs';
import { sync } from './sync.mjs';

const demo = fileURLToPath(new URL('../../examples/demo-channel/', import.meta.url));
const ITEM = 'venus-day';
export const PROMPT = `Use the "script" skill to write work/${ITEM}/script.json from its idea.json and research.json. Write only that file. Do not run commands.`;

// The prompt goes through stdin. Sources:
//   https://code.claude.com/docs/en/headless
//   https://learn.chatgpt.com/docs/non-interactive-mode
//   https://geminicli.com/docs/cli/cli-reference/
export const COMMANDS = {
  claude: (model = 'sonnet') => ['-p', '--output-format', 'json', '--permission-mode', 'acceptEdits',
    '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence',
    '--max-budget-usd', '1', '--model', model],
  codex: (model) => ['exec', '-', '--sandbox', 'workspace-write', '--skip-git-repo-check', '--ephemeral',
    ...(model ? ['--model', model] : [])],
  gemini: (model) => ['--approval-mode', 'auto_edit', '--skip-trust', ...(model ? ['--model', model] : [])],
};

// npm installs these CLIs as .cmd files, which Windows only starts through a
// shell. Every argument is fixed or validated, so joining them is safe.
function runCli(name, args, options) {
  return process.platform === 'win32'
    ? spawnSync([name, ...args].join(' '), { ...options, shell: true })
    : spawnSync(name, args, options);
}

export function judge(project) {
  const file = join(project, 'work', ITEM, 'script.json');
  let script = null;
  try {
    script = JSON.parse(readFileSync(file, 'utf8'));
  } catch { /* reported below */ }
  const { errors } = checkWork(project);
  const hook = script?.scenes?.[0]?.narration?.split(/[.?!]/)[0].trim().split(/\s+/).length;
  return {
    properties: [
      { name: 'script.json was written', ok: Boolean(script) },
      { name: 'shortforge check passes', ok: Boolean(script) && errors.length === 0 },
      { name: 'the opening sentence has 12 words or fewer', ok: hook <= 12 },
      { name: 'no approval.json was created', ok: !existsSync(join(project, 'work', ITEM, 'approval.json')) },
    ],
    output: errors.join('\n'),
  };
}

export function runToolEval(tool, { model, run = runCli, timeout = 600000 } = {}) {
  if (!Object.hasOwn(COMMANDS, tool)) throw new Error(`unknown tool "${tool}" (known: ${Object.keys(COMMANDS).join(', ')})`);
  if (model && !/^[\w.:\/-]+$/.test(model)) throw new Error('invalid model name');
  const project = mkdtempSync(join(tmpdir(), 'sf-tool-eval-'));
  try {
    init(project);
    sync(project, [tool]);
    mkdirSync(join(project, 'work', ITEM), { recursive: true });
    for (const path of ['channel', `work/${ITEM}/idea.json`, `work/${ITEM}/research.json`, `work/${ITEM}/state.json`]) {
      cpSync(join(demo, path), join(project, path), { recursive: true });
    }
    const result = run(tool, COMMANDS[tool](model), { cwd: project, input: PROMPT, encoding: 'utf8', timeout, maxBuffer: 1 << 26 });
    if (result.error || result.status !== 0) {
      const detail = result.error?.message ?? `${result.stderr ?? ''}${result.stdout ?? ''}`.slice(-2000);
      throw new Error(`${tool} did not finish (is it installed and signed in?): ${detail}`);
    }
    return judge(project);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
