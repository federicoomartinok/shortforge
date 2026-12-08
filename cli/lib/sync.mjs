// Generates tool-specific files from the single source. See docs/decisions/0001.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { stringify } from 'yaml';
import { MARKER } from '../../hooks/protect-files.mjs';
import { loadModels, loadRoles, loadSkills } from './source.mjs';

export const TOOLS = ['claude', 'codex', 'gemini'];

const READ = { claude: ['Read', 'Grep', 'Glob'], gemini: ['read_file', 'grep_search', 'glob', 'list_directory'] };
const WEB = { claude: ['WebSearch', 'WebFetch'], gemini: ['google_web_search', 'web_fetch'] };
const WRITE = { claude: ['Write', 'Edit', 'Bash'], gemini: ['write_file', 'replace', 'run_shell_command'] };
const writes = (access) => access === 'write-work' || access === 'publish';
const toolList = (tool, access) => [
  ...READ[tool],
  ...(access === 'read-web' ? WEB[tool] : []),
  ...(writes(access) ? WRITE[tool] : []),
];

const body = (role) => [
  role.body,
  '',
  `Skills (in .agents/skills/): ${role.skills.join(', ')}.`,
  `Receives: ${role.inputs.join(', ')}. Delivers: ${role.outputs.join(', ')} (see schemas/).`,
  'Follow AGENTS.md.',
].join('\n');

const markdown = (meta, text) => `---\n${stringify(meta, { lineWidth: 0 })}---\n<!-- ${MARKER} -->\n\n${text}\n`;
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

// Finds the project root from any subdirectory and needs no shell variables, so
// the same string runs under sh, cmd and PowerShell.
const locate = (tool, phase) =>
  `node -e "const p=require('path'),f=require('fs');let d=process.cwd();while(!f.existsSync(p.join(d,'hooks','run.mjs'))&&d!==p.dirname(d))d=p.dirname(d);import(require('url').pathToFileURL(p.join(d,'hooks','run.mjs')))" ${tool} ${phase}`;
const claudeCommand = (phase) => `node "\${CLAUDE_PROJECT_DIR}/hooks/run.mjs" claude ${phase}`;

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
      hooks: {
        PreToolUse: group('Bash|PowerShell|Monitor|Write|Edit|MultiEdit|NotebookEdit|Read|Grep|Glob', { command: claudeCommand('pre') }),
        PreSkillShellCommand: group('Bash|PowerShell', { command: claudeCommand('pre') }),
        PostToolUse: group('Write|Edit|MultiEdit|NotebookEdit', { command: claudeCommand('post') }),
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
};

// Folders where a marked file with no source is stale and gets removed.
const MANAGED = {
  claude: ['.claude/skills', '.claude/agents'],
  codex: ['.codex/agents'],
  gemini: ['.gemini/agents', '.agents/agents'],
};

const sameText = (a, b) => a.toString().replace(/\r\n/g, '\n') === b.toString().replace(/\r\n/g, '\n');

/**
 * Writes (or with check: true, only compares) the files for the given tools.
 * Files without the marker belong to the user and are never overwritten.
 */
export function sync(root, tools, { check = false } = {}) {
  const unknown = tools.filter((t) => !TOOLS.includes(t));
  if (unknown.length) throw new Error(`unknown tool(s): ${unknown.join(', ')} (known: ${TOOLS.join(', ')})`);
  const roles = loadRoles(root);
  if (!roles.length) throw new Error('no roles/ found: run "shortforge init" first');
  const models = loadModels(root);
  const result = { written: [], unchanged: [], removed: [], conflicts: [], drift: [] };

  for (const tool of tools) {
    const files = generators[tool](root, roles, models[tool] ?? {});
    for (const [path, content] of files) {
      const target = join(root, path);
      const next = Buffer.from(content);
      if (existsSync(target)) {
        const current = readFileSync(target);
        if (sameText(current, next)) {
          result.unchanged.push(path);
          continue;
        }
        const isSkillResource = path.startsWith('.claude/skills/') && !path.endsWith('/SKILL.md');
        if (!current.includes(MARKER) && !isSkillResource) {
          result.conflicts.push(path);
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
