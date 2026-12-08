// Translates each tool's hook payload into the neutral contract and back.
//   node hooks/run.mjs <claude|codex|gemini|antigravity> <pre|post>
import { resolve } from 'node:path';
import { check as media } from './block-media.mjs';
import { check as encoding } from './check-encoding.mjs';
import { check as isolate } from './isolate-qa.mjs';
import { readStdin } from './lib.mjs';
import { check as protect } from './protect-files.mjs';

const SHELL_TOOLS = /^(bash|powershell|shell|exec_command|run_shell_command|run_command|monitor)$/i;
const READ_TOOLS = /^(read|grep|glob|notebookread|read_file)$/i;
const PATCH_FILE = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;

// Antigravity names the same things differently. "TargetFile" belongs to its
// retired write tools, which its docs say may still appear.
function fromAntigravity({ toolCall: { name, args = {} }, cwd, workspacePaths }) {
  const tool_input = { command: args.CommandLine, file_path: args.Path ?? args.TargetFile, dir_path: args.Cwd };
  if (name === 'run_command' ? !tool_input.command : !tool_input.file_path) {
    throw new Error(`nothing to check in the ${name} call`);
  }
  return { tool_name: name, tool_input, cwd: cwd || workspacePaths?.[0] || process.cwd() };
}

export function toNeutral(raw, phase) {
  const payload = raw.toolCall ? fromAntigravity(raw) : raw;
  const { tool_name: tool = '', tool_input: input = {}, cwd = process.cwd() } = payload;
  if (READ_TOOLS.test(tool)) {
    const glob = tool.toLowerCase() === 'glob' ? String(input.pattern ?? '') : '';
    // A Glob without a path searches wherever the fixed part of its pattern says.
    const fixed = glob.replaceAll('\\', '/').split(/[*?[{]/)[0];
    const path = input.file_path ?? input.notebook_path ?? input.path ?? fixed.slice(0, fixed.lastIndexOf('/') + 1);
    // Only Claude Code reports the calling subagent (agent_type).
    return phase === 'pre'
      ? { event: 'pre-read', cwd, agent: payload.agent_type, paths: [path].filter(Boolean), pattern: glob }
      : null;
  }
  if (SHELL_TOOLS.test(tool)) {
    // Gemini says where the command runs in dir_path.
    const where = input.dir_path ? resolve(cwd, input.dir_path) : cwd;
    return phase === 'pre' ? { event: 'pre-shell', cwd: where, command: [input.command ?? ''].flat().join(' ') } : null;
  }
  const paths = tool === 'apply_patch'
    ? [...String(input.command ?? input.patch ?? '').matchAll(PATCH_FILE)].map((m) => m[1].trim())
    : [input.file_path ?? input.notebook_path].filter(Boolean);
  return paths.length ? { event: `${phase}-write`, cwd, paths } : null;
}

export function evaluate(neutral) {
  const results = neutral ? [media(neutral), protect(neutral), isolate(neutral), encoding(neutral)] : [];
  return results.find((r) => r.decision === 'block') ?? results.find((r) => r.decision === 'warn') ?? { decision: 'allow' };
}

// The last two arguments, so this also works when imported from `node -e`.
const [tool, phase] = process.argv.slice(-2);
// Antigravity reads the decision from stdout; exit codes are not documented.
const decide = (decision, reason) => process.stdout.write(JSON.stringify({ decision, reason }));

if (['claude', 'codex', 'gemini', 'antigravity'].includes(tool) && ['pre', 'post'].includes(phase)) {
  try {
    const result = evaluate(toNeutral(await readStdin(), phase));
    if (tool === 'antigravity') {
      decide(result.decision === 'block' ? 'deny' : 'allow', result.reason);
    } else if (result.decision === 'block') {
      process.stderr.write(result.reason);
      process.exitCode = 2;
    } else if (result.decision === 'warn') {
      const output = { systemMessage: result.reason };
      if (tool !== 'gemini') output.hookSpecificOutput = { hookEventName: 'PostToolUse', additionalContext: result.reason };
      process.stdout.write(JSON.stringify(output));
    }
  } catch (error) {
    // A guard that cannot run must not pass silently.
    process.stderr.write(`shortforge hook failed: ${error.message}`);
    if (tool === 'antigravity') decide('deny', `shortforge hook failed: ${error.message}`);
    else process.exitCode = phase === 'pre' ? 2 : 1;
  }
}
