// Skeleton of "eval --tool": runs one skill inside an agent CLI, without a
// prompt for input, then judges the artifact by properties, not exact text. It
// spends the user's own account, so CI never runs it.
import { spawn, spawnSync } from 'node:child_process';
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
// shell. Every argument is fixed or validated, so joining them is safe. On a
// timeout the whole process tree goes, or the agent would keep running.
export function runCli(name, args, { input, timeout, cwd }) {
  const windows = process.platform === 'win32';
  const child = windows
    ? spawn([name, ...args].join(' '), { cwd, shell: true })
    : spawn(name, args, { cwd, detached: true });
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let error;
    const timer = setTimeout(() => {
      error = new Error(`timed out after ${timeout} ms`);
      if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
      else process.kill(-child.pid, 'SIGKILL');
    }, timeout);
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-4000); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.stdin.on('error', () => {});
    child.on('error', (failure) => { error = failure; });
    child.on('close', (status) => {
      clearTimeout(timer);
      done({ status, stdout, stderr, error });
    });
    child.stdin.end(input);
  });
}

// A period ends the sentence only before a capital or the end, and not after an
// initial or a common abbreviation, so "2.5" and "e.g." do not cut it short.
export const opening = (text) => text.split(/(?<!(?:^|[\s.])(?:\p{L}|Mr|Mrs|Dr|St|vs))[.?!](?=\s+\p{Lu}|\s*$)/u)[0].trim();

export function judge(project) {
  const file = join(project, 'work', ITEM, 'script.json');
  let script = null;
  try {
    script = JSON.parse(readFileSync(file, 'utf8'));
  } catch { /* reported below */ }
  const { errors } = checkWork(project);
  const narration = script?.scenes?.[0]?.narration;
  const hook = narration && opening(narration).split(/\s+/).length;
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

export async function runToolEval(tool, { model, run = runCli, timeout = 600000 } = {}) {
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
    const result = await run(tool, COMMANDS[tool](model), { cwd: project, input: PROMPT, timeout });
    if (result.error || result.status !== 0) {
      const detail = result.error?.message ?? `${result.stderr ?? ''}${result.stdout ?? ''}`.slice(-2000);
      throw new Error(`${tool} did not finish (is it installed and signed in?): ${detail}`);
    }
    return judge(project);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
