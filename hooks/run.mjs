// Translates each tool's hook payload into the neutral contract and back.
//   node hooks/run.mjs <claude|codex|gemini|antigravity|cursor|devin|copilot> <pre|post>
// OpenCode runs plugins instead of commands: see hooks/opencode.mjs.
import { resolve } from 'node:path';
import { check as media } from './block-media.mjs';
import { check as encoding } from './check-encoding.mjs';
import { check as isolate } from './isolate-qa.mjs';
import { readStdin } from './lib.mjs';
import { check as decisions } from './protect-decisions.mjs';
import { check as protect } from './protect-files.mjs';

const SHELL_TOOLS = /^(bash|powershell|shell|exec|exec_command|run_shell_command|run_command|monitor)$/i;
const READ_TOOLS = /^(read|grep|glob|notebookread|read_file)$/i;
// Indented headers count too: we do not know which patch readers trim lines.
const PATCH_FILE = /^[^\S\r\n]*\*\*\*[^\S\r\n]+(?:(?:Add|Update|Delete) File|Move to):[^\S\r\n]*(.+)$/gm;
const PATCH_TOOLS = /^(apply_patch|patch)$/;

// Every argument that may name a file. All of them are checked: which one the
// tool really uses is not always documented.
const PATH_KEYS = ['file_path', 'filePath', 'path', 'target_file', 'notebook_path'];
export function pathsOf(input) {
  const values = PATH_KEYS.map((key) => input[key]).filter((v) => v !== undefined && v !== null && v !== '');
  // A list or an object cannot be checked, so it must not be dropped.
  if (values.some((v) => typeof v !== 'string')) throw new Error('a path argument is not text');
  return values;
}

// Antigravity names the same things differently. "TargetFile" belongs to its
// retired write tools, which its docs say may still appear.
function fromAntigravity({ toolCall: { name, args = {} }, cwd, workspacePaths }) {
  const tool_input = { command: args.CommandLine, file_path: args.Path, target_file: args.TargetFile, dir_path: args.Cwd };
  if (name === 'run_command' ? !tool_input.command : !pathsOf(tool_input).length) {
    throw new Error(`nothing to check in the ${name} call`);
  }
  return { tool_name: name, tool_input, cwd: cwd || workspacePaths?.[0] || process.cwd() };
}

// The docs of Cursor, Devin and Copilot name few file-tool arguments, so the
// likely spellings are all accepted. A write with none of them is blocked.
function fileTool(tool_name, input, cwd, extra = {}) {
  const shell = SHELL_TOOLS.test(tool_name);
  const tool_input = shell
    ? { command: input.command, dir_path: input.working_directory ?? input.workdir }
    : input;
  const readable = shell
    ? tool_input.command
    : READ_TOOLS.test(tool_name) || PATCH_TOOLS.test(tool_name) || pathsOf(input).length;
  if (!readable) throw new Error(`nothing to check in the ${tool_name} call`);
  return { tool_name, tool_input, cwd, ...extra };
}

// https://docs.grok.com/build/agents-window/hooks (cursor.com/docs/hooks redirects there)
function fromCursor(raw) {
  const root = process.env.CURSOR_PROJECT_DIR || raw.workspace_roots?.[0] || process.cwd();
  const cwd = raw.cwd || root;
  switch (raw.hook_event_name) {
    case 'beforeShellExecution': return fileTool('shell', raw, cwd);
    case 'beforeReadFile': return fileTool('read', raw, cwd);
    case 'preToolUse': return fileTool(String(raw.tool_name).toLowerCase(), raw.tool_input ?? {}, cwd);
    default: throw new Error(`unexpected Cursor event "${raw.hook_event_name}"`);
  }
}

// https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks (no cwd in the payload)
function fromDevin(raw) {
  const cwd = raw.cwd || process.env.DEVIN_PROJECT_DIR || process.cwd();
  return fileTool(raw.tool_name, raw.tool_input ?? {}, cwd);
}

// https://docs.github.com/en/copilot/reference/hooks-configuration (camelCase payload)
function fromCopilot(raw) {
  let args = raw.toolArgs ?? {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      args = { patch: args }; // apply_patch may hand over the patch itself
    }
  }
  let tool = raw.toolName;
  if (tool === 'view' || (tool === 'str_replace_editor' && args.command === 'view')) tool = 'read';
  if (tool === 'rg') tool = 'grep';
  // agentType is reported "when known" for calls made inside a subagent.
  return fileTool(tool, args, raw.cwd || process.cwd(), { agent_type: raw.agentType });
}

const ADAPTERS = { cursor: fromCursor, devin: fromDevin, copilot: fromCopilot };

export function toNeutral(raw, phase, from) {
  const payload = ADAPTERS[from] ? ADAPTERS[from](raw) : raw.toolCall ? fromAntigravity(raw) : raw;
  const { tool_name: tool = '', tool_input: input = {}, cwd = process.cwd() } = payload;
  if (READ_TOOLS.test(tool)) {
    const glob = tool.toLowerCase() === 'glob' ? String(input.pattern ?? '') : '';
    // A Glob without a path searches wherever the fixed part of its pattern says.
    const fixed = glob.replaceAll('\\', '/').split(/[*?[{]/)[0];
    const named = pathsOf(input);
    const paths = named.length ? named : [fixed.slice(0, fixed.lastIndexOf('/') + 1)].filter(Boolean);
    // Claude Code, Copilot and OpenCode report the calling subagent.
    return phase === 'pre'
      ? { event: 'pre-read', cwd, agent: payload.agent_type, paths, pattern: glob }
      : null;
  }
  if (SHELL_TOOLS.test(tool)) {
    // Gemini says where the command runs in dir_path.
    const where = input.dir_path ? resolve(cwd, input.dir_path) : cwd;
    // Which shell reads the line, when the tool's name says so.
    const shell = /^(?:bash|powershell)$/i.test(tool) ? tool.toLowerCase() : undefined;
    return phase === 'pre' ? { event: 'pre-shell', cwd: where, command: [input.command ?? ''].flat().join(' '), ...(shell && { shell }) } : null;
  }
  const paths = pathsOf(input);
  if (PATCH_TOOLS.test(tool)) {
    const texts = [input.patch, input.input, input.command].filter((v) => typeof v === 'string' && v);
    const headers = texts.map((text) => [...text.matchAll(PATCH_FILE)].map((m) => m[1].trim()));
    // A patch in a format we cannot read could write anywhere.
    if (phase === 'pre' && (!texts.length || headers.some((found) => !found.length))) {
      throw new Error(`cannot tell which files the ${tool} call changes (a line that looks like a patch header counts as one, even as context)`);
    }
    paths.push(...headers.flat());
  }
  // A delete takes whatever it names, a folder included.
  const deletes = /delete|remove/i.test(tool);
  // What the call writes, for the guard that keeps memory/decisions.md append-only.
  const edits = Array.isArray(input.edits)
    ? input.edits.map((e) => ({ old: e.old_string ?? e.oldText, new: e.new_string ?? e.newText }))
    : input.old_string !== undefined ? [{ old: input.old_string, new: input.new_string }] : undefined;
  const text = typeof input.content === 'string' ? input.content : undefined;
  const patch = PATCH_TOOLS.test(tool) ? [input.patch, input.input, input.command].find((v) => typeof v === 'string' && v) : undefined;
  return paths.length ? { event: `${phase}-write`, cwd, paths, ...(deletes && { deletes }), ...(edits && { edits }), ...(text !== undefined && { content: text }), ...(patch && { patch }) } : null;
}

export function evaluate(neutral) {
  const results = neutral ? [media(neutral), protect(neutral), decisions(neutral), isolate(neutral), encoding(neutral)] : [];
  return results.find((r) => r.decision === 'block') ?? results.find((r) => r.decision === 'warn') ?? { decision: 'allow' };
}

// The last two arguments, so this also works when imported from `node -e`.
const [tool, phase] = process.argv.slice(-2);

// Tools that read the decision from stdout. It does not depend on the exit code
// surviving the shell that runs the command.
const VERDICTS = {
  // Antigravity does not document exit codes.
  antigravity: ({ decision, reason }) => ({ decision: decision === 'block' ? 'deny' : 'allow', reason }),
  // Cursor's permission hooks need an answer either way when failClosed is set.
  cursor: ({ decision, reason }) => (decision === 'block'
    ? { permission: 'deny', user_message: reason, agent_message: reason }
    : { permission: 'allow' }),
  devin: ({ decision, reason }) => {
    if (decision === 'block') return { decision, reason };
    if (decision === 'warn') return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: reason } };
    return null;
  },
  copilot: ({ decision, reason }) => {
    if (decision === 'block') return { permissionDecision: 'deny', permissionDecisionReason: reason };
    if (decision === 'warn') return { additionalContext: reason };
    return null;
  },
};

// Claude Code: a JSON "deny" does not depend on the exit code. "powershell
// -Command" turns 2 into 1, which does not block, and not every runner restores
// it. Outside Windows exit 2 stays as a second layer. "decision" is for Devin,
// which also loads .claude/settings.json.
//   https://code.claude.com/docs/en/hooks#pretooluse-decision-control
//   https://code.claude.com/docs/en/hooks#exit-code-output
function denyClaude(reason) {
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason,
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }));
  process.stderr.write(reason);
  if (process.platform !== 'win32') process.exitCode = 2;
}

function answer(result) {
  const verdict = VERDICTS[tool](result);
  if (verdict) process.stdout.write(JSON.stringify(verdict));
}

if (['claude', 'codex', 'gemini', ...Object.keys(VERDICTS)].includes(tool) && ['pre', 'post'].includes(phase)) {
  try {
    const result = evaluate(toNeutral(await readStdin(), phase, tool));
    if (VERDICTS[tool]) {
      answer(result);
    } else if (result.decision === 'block' && tool === 'claude') {
      denyClaude(result.reason);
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
    const reason = `shortforge hook failed: ${error.message}`;
    if (tool === 'claude' && phase === 'pre') {
      denyClaude(reason);
    } else {
      process.stderr.write(reason);
      if (VERDICTS[tool] && phase === 'pre') answer({ decision: 'block', reason });
      else process.exitCode = phase === 'pre' ? 2 : 1;
    }
  }
}
