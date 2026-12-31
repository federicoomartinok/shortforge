// Generates tool-specific files from the single source. See docs/decisions/0001.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { stringify } from 'yaml';
import { MARKER } from '../../hooks/protect-files.mjs';
import { loadModels, loadRoles, loadSkills } from './source.mjs';

export const TOOLS = ['claude', 'codex', 'gemini', 'cursor', 'opencode', 'devin', 'copilot'];

const READ = {
  claude: ['Read', 'Grep', 'Glob'], gemini: ['read_file', 'grep_search', 'glob', 'list_directory'],
  devin: ['read', 'grep', 'glob'], copilot: ['read', 'search'],
};
const WEB = {
  claude: ['WebSearch', 'WebFetch'], gemini: ['google_web_search', 'web_fetch'],
  devin: ['webfetch', 'web_search'], copilot: ['web'],
};
const WRITE = {
  claude: ['Write', 'Edit', 'Bash'], gemini: ['write_file', 'replace', 'run_shell_command'],
  devin: ['write', 'edit', 'exec'], copilot: ['edit', 'execute'],
};
const writes = (access) => access === 'write-work' || access === 'publish';
const toolList = (tool, access) => [
  ...READ[tool],
  ...(access === 'read-web' ? WEB[tool] : []),
  ...(writes(access) ? WRITE[tool] : []),
];

// A role that writes can have no artifact of its own and still edit a file it
// names, such as the publishing queue.
const delivers = ({ access, outputs }) => {
  if (outputs.length) return `${outputs.join(', ')} (see schemas/)`;
  return writes(access) ? 'no artifact of its own; it edits the files named above' : 'findings as text, no file';
};

const body = (role) => [
  role.body,
  '',
  ...(role.skills.length ? [`Skills (in .agents/skills/): ${role.skills.join(', ')}.`] : []),
  `Receives: ${role.inputs.join(', ')}. Delivers: ${delivers(role)}.`,
  'Follow AGENTS.md.',
].join('\n');

const markdown = (meta, text) => `---\n${stringify(meta, { lineWidth: 0 })}---\n<!-- ${MARKER} -->\n\n${text}\n`;
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

// Finds the project root from any subdirectory and needs no shell variables, so
// the same string runs under sh, cmd and PowerShell. `env` names the variable in
// which the tool reports the root; `mark` puts the marker where JSON has no
// other safe place for it.
const locate = (tool, phase, { env, mark } = {}) =>
  `node -e "${mark ? `/* ${MARKER} */ ` : ''}const p=require('path'),f=require('fs');let d=${env ? `process.env.${env}||` : ''}process.cwd();while(!f.existsSync(p.join(d,'hooks','run.mjs'))&&d!==p.dirname(d))d=p.dirname(d);import(require('url').pathToFileURL(p.join(d,'hooks','run.mjs')))" ${tool} ${phase}`;
// Cursor, Devin and Copilot also load .claude/settings.json, some of them through
// PowerShell, where "${CLAUDE_PROJECT_DIR}" would expand to nothing.
const claudeCommand = (phase) => locate('claude', phase, { env: 'CLAUDE_PROJECT_DIR' });

// Saves the conversation as Markdown before it is shortened or closed (scripts/memory-export.mjs).
// Only the project's own script runs, never one in a folder above it.
// It must never stop the agent: a missing script or any error is ignored.
const memoryCommand = `node -e "const p=require('path'),f=require('fs');let d=process.env.CLAUDE_PROJECT_DIR||process.cwd();while(!f.existsSync(p.join(d,'hooks','run.mjs'))&&d!==p.dirname(d))d=p.dirname(d);import(require('url').pathToFileURL(p.join(d,'scripts','memory-export.mjs'))).catch(()=>{})" hook`;

// Deny rules for Claude Code, which it enforces also with permissions skipped.
// A rule matches the text of a command, so each is written for both shells, and
// a script that reads or deletes on its own still gets through. JSON takes no
// comments: the reason for each is here.
const SECRET_FILES = ['.env', '.env.local', '.env.*.local', 'secrets/**']; // credentials are the human's
const DENIED_COMMANDS = [
  'git reset --hard*', 'git -C * reset --hard*', // throws away uncommitted work
  'git clean *', 'git -C * clean *', // deletes files git never saved
  'git checkout .', 'git checkout -- *', 'git restore *', // discards edits
  'git checkout * -- *', 'git -C * checkout -- *', 'git -C * checkout * -- *', // the same, with a folder, options or a name between
  'git checkout * .', 'git -C * checkout .', 'git -C * checkout * .', 'git -C * restore *', // the same, over a whole folder or in another one
  'git stash drop*', 'git stash clear*', // loses work set aside, maybe another session's
  'git -C * stash drop*', 'git -C * stash clear*',
  'git push *--force*', 'git push * -f*', 'git push -f*', // rewrites history others hold
  'git -C * push *--force*', 'git -C * push * -f*', 'git -C * push -f*',
  'gh pr merge *', // merging is the owner's decision
];
const DENY = [
  ...SECRET_FILES.map((file) => `Read(//**/${file})`),
  ...DENIED_COMMANDS.flatMap((command) => [`Bash(${command})`, `PowerShell(${command})`]),
];

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Claude's settings hold the user's permissions beside our hooks. Theirs stay,
// and each of our deny rules they lack is added once. A file of their own is
// completed only when it holds nothing but permissions; null leaves it as it is.
function withUserRules(ours, theirs) {
  let yours;
  try {
    yours = JSON.parse(theirs);
  } catch {
    return null;
  }
  if (!isMap(yours)) return null;
  const only = Object.keys(yours).join() === 'permissions';
  if (!only && !theirs.includes(MARKER)) return null;
  const permissions = yours.permissions ?? {};
  const deny = isMap(permissions) ? permissions.deny ?? [] : null;
  if (!Array.isArray(deny)) return null;
  const mine = JSON.parse(ours);
  const merged = { ...mine, permissions: { ...permissions, deny: [...deny, ...mine.permissions.deny.filter((rule) => !deny.includes(rule))] } };
  return { content: json(merged), same: isDeepStrictEqual(yours, merged), only: only && !theirs.includes(MARKER) };
}

const group = (matcher, hook) => [{ matcher, hooks: [{ type: 'command', ...hook }] }];
const STATUS = `shortforge guard (${MARKER})`;

const generators = {
  claude(root, roles, models) {
    const files = new Map();
    for (const skill of loadSkills(root)) {
      for (const entry of readdirSync(skill.dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const source = join(entry.parentPath, entry.name);
        const path = relative(skill.dir, source).replaceAll('\\', '/');
        files.set(`.claude/skills/${skill.name}/${path}`, path === 'SKILL.md'
          ? `---\n${skill.raw}\n---\n<!-- ${MARKER} -->\n${skill.body}`
          : readFileSync(source));
      }
    }
    for (const role of roles) {
      const meta = { name: role.name, description: role.description, tools: toolList('claude', role.access).join(', ') };
      if (models[role.tier]) meta.model = models[role.tier];
      files.set(`.claude/agents/${role.name}.md`, markdown(meta, body(role)));
    }
    // Every tool that runs a command or writes a file, plus the read tools for
    // blind QA. Monitor must be named: a "Bash" matcher covers it only from
    // Claude Code 2.1.314. Skill "!" commands skip PreToolUse altogether.
    files.set('.claude/settings.json', json({
      env: { SHORTFORGE_GENERATED: MARKER },
      permissions: { deny: DENY },
      hooks: {
        PreToolUse: group('Bash|PowerShell|Monitor|Write|Edit|MultiEdit|NotebookEdit|Read|Grep|Glob', { command: claudeCommand('pre') }),
        PreSkillShellCommand: group('Bash|PowerShell', { command: claudeCommand('pre') }),
        PostToolUse: group('Write|Edit|MultiEdit|NotebookEdit', { command: claudeCommand('post') }),
        PreCompact: [{ hooks: [{ type: 'command', command: memoryCommand, timeout: 60 }] }],
        SessionEnd: [{ hooks: [{ type: 'command', command: memoryCommand, timeout: 30 }] }],
      },
    }));
    return files;
  },

  // Codex reads AGENTS.md and .agents/skills/ natively.
  codex(root, roles, models) {
    const files = new Map();
    const q = JSON.stringify; // a JSON string is a valid TOML basic string
    for (const role of roles) {
      files.set(`.codex/agents/${role.name}.toml`, [
        `# ${MARKER}`,
        `name = ${q(role.name)}`,
        `description = ${q(role.description)}`,
        ...(models[role.tier] ? [`model = ${q(models[role.tier])}`] : []),
        `sandbox_mode = ${q(writes(role.access) ? 'workspace-write' : 'read-only')}`,
        `developer_instructions = ${q(body(role))}`,
        '',
      ].join('\n'));
    }
    files.set('.codex/hooks.json', json({
      hooks: {
        PreToolUse: group('Bash|apply_patch', { statusMessage: STATUS, command: locate('codex', 'pre') }),
        PostToolUse: group('apply_patch', { statusMessage: STATUS, command: locate('codex', 'post') }),
      },
    }));
    return files;
  },

  // Gemini CLI, plus .agents/agents/ and .agents/hooks.json for Antigravity CLI.
  gemini(root, roles, models) {
    const files = new Map();
    for (const role of roles) {
      const base = { name: role.name, description: role.description };
      const meta = { ...base, kind: 'local', tools: toolList('gemini', role.access) };
      if (models[role.tier]) meta.model = models[role.tier];
      files.set(`.gemini/agents/${role.name}.md`, markdown(meta, body(role)));
      files.set(`.agents/agents/${role.name}.md`, markdown(base, body(role)));
    }
    const guard = (phase) => ({ name: `shortforge-${phase}`, description: STATUS, command: locate('gemini', phase) });
    // Antigravity CLI keys the file by hook name, which carries the marker.
    files.set('.agents/hooks.json', json({
      [STATUS]: {
        PreToolUse: group('run_command|write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content', {
          command: locate('antigravity', 'pre'), timeout: 30,
        }),
      },
    }));
    files.set('.gemini/settings.json', json({
      hooks: {
        BeforeTool: group('run_shell_command|write_file|replace', guard('pre')),
        AfterTool: group('write_file|replace', guard('post')),
      },
      context: { fileName: ['AGENTS.md'] },
    }));
    return files;
  },

  // Cursor, now documented as Grok Build's Agents Window. It reads AGENTS.md and
  // .agents/skills/ natively.
  //   https://docs.grok.com/build/agents-window/rules
  //   https://docs.grok.com/build/agents-window/skills
  //   https://docs.grok.com/build/agents-window/subagents
  //   https://docs.grok.com/build/agents-window/hooks
  cursor(root, roles, models) {
    const files = new Map();
    for (const role of roles) {
      const meta = { name: role.name, description: role.description, readonly: !writes(role.access) };
      if (models[role.tier]) meta.model = models[role.tier];
      files.set(`.cursor/agents/${role.name}.md`, markdown(meta, body(role)));
    }
    const guard = (matcher) => [{
      command: locate('cursor', 'pre', { env: 'CURSOR_PROJECT_DIR', mark: true }),
      ...(matcher && { matcher }),
      timeout: 30,
      failClosed: true,
    }];
    // No post-write warning: afterFileEdit takes no output.
    files.set('.cursor/hooks.json', json({
      version: 1,
      hooks: { beforeShellExecution: guard(), beforeReadFile: guard(), preToolUse: guard('Write|Delete|Grep') },
    }));
    return files;
  },

  // OpenCode reads AGENTS.md and .agents/skills/ natively. The V1 "permission"
  // field is used because V2 translates it and V1 ignores the V2 one.
  //   https://opencode.ai/docs/rules/
  //   https://opencode.ai/docs/skills/
  //   https://opencode.ai/docs/agents/
  //   https://opencode.ai/docs/migrate-v1
  //   https://opencode.ai/docs/plugins/
  opencode(root, roles, models) {
    const files = new Map();
    for (const role of roles) {
      const permission = {
        ...(!writes(role.access) && { edit: 'deny', bash: 'deny' }),
        ...(role.access !== 'read-web' && { webfetch: 'deny', websearch: 'deny' }),
        task: 'deny',
      };
      const meta = { description: role.description, mode: 'subagent', permission };
      if (models[role.tier]) meta.model = models[role.tier];
      files.set(`.opencode/agents/${role.name}.md`, markdown(meta, body(role)));
    }
    files.set('.opencode/plugins/shortforge.js', `// ${MARKER}\nexport { default } from '../../hooks/opencode.mjs';\n`);
    return files;
  },

  // Devin CLI and Devin Desktop (formerly Windsurf). Both read AGENTS.md and
  // .agents/skills/ natively. Custom subagents are marked experimental.
  //   https://docs.devin.ai/cli/extensibility/rules
  //   https://docs.devin.ai/cli/extensibility/skills/overview
  //   https://docs.devin.ai/cli/subagents
  //   https://docs.devin.ai/cli/extensibility/hooks/overview
  devin(root, roles, models) {
    const files = new Map();
    for (const role of roles) {
      const meta = { name: role.name, description: role.description, 'allowed-tools': toolList('devin', role.access) };
      if (models[role.tier]) meta.model = models[role.tier];
      files.set(`.devin/agents/${role.name}.md`, markdown(meta, body(role)));
    }
    const command = (phase) => ({ command: locate('devin', phase, { env: 'DEVIN_PROJECT_DIR', mark: true }), timeout: 30 });
    // In this file the events are the top level: there is no "hooks" wrapper.
    files.set('.devin/hooks.v1.json', json({
      PreToolUse: group('^(exec|read|grep|glob|write|edit|apply_patch|notebook_edit)$', command('pre')),
      PostToolUse: group('^(write|edit|apply_patch|notebook_edit)$', command('post')),
    }));
    return files;
  },

  // GitHub Copilot (CLI, cloud agent, VS Code). It reads AGENTS.md and
  // .agents/skills/ natively.
  //   https://docs.github.com/en/copilot/reference/custom-instructions-support
  //   https://docs.github.com/en/copilot/concepts/agents/about-agent-skills
  //   https://docs.github.com/en/copilot/reference/custom-agents-configuration
  //   https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference
  //   https://docs.github.com/en/copilot/reference/hooks-configuration
  copilot(root, roles, models) {
    const files = new Map();
    for (const role of roles) {
      const meta = { name: role.name, description: role.description, tools: toolList('copilot', role.access) };
      if (models[role.tier]) meta.model = models[role.tier];
      // Without this a subagent does not get AGENTS.md.
      meta['include-custom-instructions'] = true;
      files.set(`.github/agents/${role.name}.agent.md`, markdown(meta, body(role)));
    }
    const guard = (phase, matcher) => [{
      type: 'command',
      matcher,
      env: { SHORTFORGE_GENERATED: MARKER },
      command: locate('copilot', phase),
      cwd: '.',
      timeoutSec: 30,
    }];
    files.set('.github/hooks/shortforge.json', json({
      version: 1,
      hooks: {
        preToolUse: guard('pre', 'bash|powershell|view|glob|grep|rg|create|edit|apply_patch|str_replace_editor'),
        postToolUse: guard('post', 'create|edit|apply_patch|str_replace_editor'),
      },
    }));
    return files;
  },
};

// Folders where a marked file with no source is stale and gets removed.
const MANAGED = {
  claude: ['.claude/skills', '.claude/agents'],
  codex: ['.codex/agents'],
  gemini: ['.gemini/agents', '.agents/agents'],
  cursor: ['.cursor/agents'],
  opencode: ['.opencode/agents'],
  devin: ['.devin/agents'],
  copilot: ['.github/agents'],
};

// `init` never overwrites, so a project may hold older hooks, or a mix of old and
// new ones. The guards of these tools would then pass what they should block, so
// every hook file has to match this version's.
const NEEDS_HOOKS = ['cursor', 'opencode', 'devin', 'copilot'];
const HOOKS = fileURLToPath(new URL('../../hooks/', import.meta.url));
export const outdatedHooks = (root) => readdirSync(HOOKS).filter((name) => {
  const file = join(root, 'hooks', name);
  return !existsSync(file) || !sameText(readFileSync(file), readFileSync(join(HOOKS, name)));
});
function checkRunners(root, tools) {
  const tool = tools.find((t) => NEEDS_HOOKS.includes(t));
  if (!tool) return;
  const outdated = outdatedHooks(root);
  if (outdated.length) {
    throw new Error(`hooks/ differs from this version (${outdated.join(', ')}), which the ${tool} adapter needs: replace your hooks/ folder with the one from ShortForge`);
  }
}

const sameText = (a, b) => a.toString().replace(/\r\n/g, '\n') === b.toString().replace(/\r\n/g, '\n');

// The files that wire the guard into a tool.
const HOOK_FILE = /(?:^|\/)(?:settings\.json|hooks(?:\.v1)?\.json|shortforge\.json|plugins\/shortforge\.js)$/;

// Our entries carry the mark, so a file of your own that has them carries it
// too. A hook file is yours when it holds something we did not write: another
// command, another setting or one entry more. sync leaves such a file alone.
function holdsYours(path, ours, theirs) {
  if (path.endsWith('.js')) {
    const code = (text) => text.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith('//'));
    return code(theirs).some((line) => !code(ours).includes(line));
  }
  const added = (mine, yours, key) => {
    if (Array.isArray(yours)) return !Array.isArray(mine) || yours.length > mine.length || yours.some((v, i) => added(mine[i], v));
    if (yours && typeof yours === 'object') {
      return !mine || Object.entries(yours).some(([k, v]) => !Object.hasOwn(mine, k) || added(mine[k], v, k));
    }
    return key === 'command' && !/run\.mjs|memory-export\.mjs/.test(yours);
  };
  try {
    return added(JSON.parse(ours), JSON.parse(theirs));
  } catch {
    return true;
  }
}

// Whether a hook file of your own still has every entry of ours that runs the
// guard, at the same place, with hooks left on. Labels do not matter.
function keepsGuard(path, ours, theirs) {
  if (path.endsWith('.js')) return /^\s*(?:import|export)\b.*hooks\/opencode\.mjs/m.test(theirs);
  const parse = (text) => JSON.parse(text, (key, value) => (key === 'statusMessage' || key === 'description' ? undefined : value));
  const kept = (mine, yours) => {
    if (Array.isArray(mine)) {
      return mine.every((entry) => !JSON.stringify(entry).includes('run.mjs')
        || (Array.isArray(yours) && yours.some((other) => isDeepStrictEqual(other, entry))));
    }
    return !mine || typeof mine !== 'object' || Object.entries(mine).every(([key, value]) => kept(value, yours?.[key]));
  };
  try {
    const yours = parse(theirs);
    return yours.disableAllHooks !== true && kept(parse(ours), yours);
  } catch {
    return false;
  }
}

/**
 * Writes (or with check: true, only compares) the files for the given tools.
 * Files without the marker belong to the user and are never overwritten.
 */
export function sync(root, tools, { check = false } = {}) {
  const unknown = tools.filter((t) => !TOOLS.includes(t));
  if (unknown.length) throw new Error(`unknown tool(s): ${unknown.join(', ')} (known: ${TOOLS.join(', ')})`);
  const roles = loadRoles(root);
  if (!roles.length) throw new Error('no roles/ found: run "shortforge init" first');
  checkRunners(root, tools);
  const models = loadModels(root);
  // "managed" are the existing files that are ours; "unguarded", the hook files
  // of your own that do not run the guard.
  // "extendable", settings holding only your permissions, which sync completes.
  const result = { written: [], unchanged: [], removed: [], conflicts: [], drift: [], managed: [], unguarded: [], extendable: [] };

  for (const tool of tools) {
    const files = generators[tool](root, roles, models[tool] ?? {});
    for (const [path, content] of files) {
      const target = join(root, path);
      let next = Buffer.from(content);
      if (existsSync(target)) {
        const current = readFileSync(target);
        const rules = path === '.claude/settings.json' ? withUserRules(String(content), current.toString()) : null;
        if (rules) next = Buffer.from(rules.content);
        if (rules?.only) result.extendable.push(path);
        const same = rules?.same || sameText(current, next);
        const yours = !same && HOOK_FILE.test(path) && holdsYours(path, String(next), current.toString());
        if (current.includes(MARKER) && !yours) result.managed.push(path);
        if (same) {
          result.unchanged.push(path);
          continue;
        }
        const isSkillResource = path.startsWith('.claude/skills/') && !path.endsWith('/SKILL.md');
        if (yours || (!current.includes(MARKER) && !isSkillResource && !rules?.only)) {
          result.conflicts.push(path);
          if (HOOK_FILE.test(path) && !keepsGuard(path, content, current.toString())) result.unguarded.push(path);
          continue;
        }
      }
      if (check) {
        result.drift.push(path);
      } else {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, next);
        result.written.push(path);
      }
    }
    for (const folder of MANAGED[tool]) {
      if (!existsSync(join(root, folder))) continue;
      for (const entry of readdirSync(join(root, folder), { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(entry.parentPath, entry.name);
        const path = relative(root, full).replaceAll('\\', '/');
        if (files.has(path) || !readFileSync(full).includes(MARKER)) continue;
        if (check) {
          result.managed.push(path);
          result.drift.push(path);
        } else {
          rmSync(full);
          result.removed.push(path);
        }
      }
    }
  }
  return result;
}
