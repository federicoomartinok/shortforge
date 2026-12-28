import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { doc, INSTALLATION } from './docs.mjs';
import { encoders, shortcomings, version } from './engine.mjs';
import { loadLimits, loadModels, loadRoles, loadSkills } from './source.mjs';
import { outdatedHooks, sync, TOOLS } from './sync.mjs';

const GENERATED = {
  claude: '.claude/settings.json', codex: '.codex/hooks.json', gemini: '.gemini/settings.json',
  cursor: '.cursor/hooks.json', opencode: '.opencode/plugins/shortforge.js',
  devin: '.devin/hooks.v1.json', copilot: '.github/hooks/shortforge.json',
};
const warning = (message) => Object.assign(new Error(message), { warning: true });

// The template's fields with nothing after them, on their line or below it.
function emptyFields(text) {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, at) => {
    const field = line.match(/^- \*\*([^*]+?):\*\*\s*$/);
    if (!field) return [];
    // An answer below is indented; another field or a heading is not one.
    const below = lines.slice(at + 1).find((next) => next.trim());
    return below && /^\s/.test(below) ? [] : [field[1]];
  });
}

/** Whether what was installed works; the project's own checks do not count. */
export const installed = (results) => !results.some((r) => r.level === 'fail'
  || (r.level === 'warn' && /^(?:ffmpeg|hooks|hook files|sync.*)$/.test(r.name)));

/** What a project needs, beyond a working installation, before its first video. */
export const PROJECT_CHECKS = ['channel profile', 'voice'];

// A module that says it is no voice, as docs/voice.md writes it. Read, not run: it is your code.
const declaresStandIn = (file) => /^\s*export\s+const\s+standIn\b/m.test(readFileSync(file, 'utf8'));

// A voice module of your own, or a video already made with a voice or recording.
function hasVoice(root) {
  const own = join(root, 'tts');
  if (existsSync(own) && readdirSync(own).some((name) => name.endsWith('.mjs') && name !== 'silent.mjs' && !declaresStandIn(join(own, name)))) return true;
  const work = join(root, 'work');
  return existsSync(work) && readdirSync(work).some((id) => {
    try {
      const { provider, standIn } = JSON.parse(readFileSync(join(work, id, 'render-plan.json'), 'utf8')).voice;
      return Boolean(provider) && provider !== 'silent' && !standIn;
    } catch {
      return false;
    }
  });
}

export function doctor(root) {
  const results = [];
  const run = (name, fn) => {
    try {
      results.push({ level: 'ok', name, detail: fn() ?? '' });
    } catch (error) {
      results.push({ level: error.warning ? 'warn' : 'fail', name, detail: error.message });
    }
  };
  const read = (file) => readFileSync(join(root, file), 'utf8');

  run('node version', () => {
    if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node 22 or newer is required');
    return process.versions.node;
  });
  run('shortforge', () => `${INSTALLATION} (<shortforge> in the project's files; documents in docs/)`);
  run('AGENTS.md', () => {
    if (read('AGENTS.md').split('\n').length >= 200) throw warning('keep it under 200 lines');
  });
  run('CLAUDE.md', () => {
    if (!read('CLAUDE.md').includes('@AGENTS.md')) throw warning('should contain @AGENTS.md');
  });
  run('skills', () => `${loadSkills(root).length} valid`);
  run('roles', () => `${loadRoles(root).length} valid`);
  run('model tiers', () => {
    const set = Object.values(loadModels(root)).some((m) => Object.values(m ?? {}).some(Boolean));
    return set ? 'configured' : 'not set: each tool uses its default model';
  });
  run('loop limits', () => Object.entries(loadLimits(root)).map(([key, value]) => `${key} ${value}`).join(', '));
  run('ffmpeg', () => {
    try {
      const found = version();
      const problems = shortcomings(found.version, encoders());
      if (problems.length) throw new Error(problems.join('; '));
      return `${found.version} (${found.path})`;
    } catch (error) {
      // Only rendering needs it, so a project without video work is still fine.
      throw warning(error.message);
    }
  });
  run('hooks', () => {
    const runner = join(root, 'hooks', 'run.mjs');
    if (!existsSync(runner)) throw new Error('hooks/run.mjs is missing');
    const probe = (command) => spawnSync(process.execPath, [runner, 'claude', 'pre'], {
      input: JSON.stringify({ cwd: root, tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8',
    });
    const media = probe('ffplay x.mp4');
    const denies = media.stdout.includes('"permissionDecision":"deny"');
    // Older hooks block with the exit code and the reason on stderr. A runner that
    // crashes exits 2 as well, with another message.
    const older = media.status === 2 && /Playing audio or video/.test(media.stderr);
    if (!denies && !older) throw new Error('the media guard did not block');
    const harmless = probe('git status');
    if (harmless.status !== 0 || harmless.stdout) throw new Error('the guard blocked a harmless command');
    if (!denies) throw warning('hooks/ is outdated: it blocks by exit code only. Replace it with the one from ShortForge');
    return 'block and allow both work when run directly';
  });

  // Codex skips a project's hooks until its user approves them, and that
  // approval is not the project's to read: never reported as ok.
  if (existsSync(join(root, GENERATED.codex))) {
    run('codex hooks', () => {
      throw warning('not checked: Codex skips a project\'s hooks until you approve them. Start "codex" in this folder, trust the folder, run /hooks and approve them; again when they change');
    });
  }

  // Warnings only: the installation works without them.
  run('channel profile', () => {
    const file = join(root, 'channel', 'profile.md');
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (!text.trim()) throw warning('channel/profile.md is missing or empty: describe your channel there');
    const empty = emptyFields(text);
    if (empty.length) throw warning(`fill in channel/profile.md: ${empty.join(', ')}`);
    return 'filled in';
  });
  run('voice', () => {
    if (!hasVoice(root)) throw warning(`no voice yet, and a silent draft cannot be approved, nor a video with other sounds in place of a voice: add tts/<name>.mjs, or render with --audio <file> (${doc('voice.md')})`);
    return 'found';
  });

  // Whatever the tool: an old guard next to a new runner protects less.
  run('hook files', () => {
    const outdated = outdatedHooks(root);
    if (outdated.length) throw warning(`differ from this version (${outdated.join(', ')}): replace your hooks/ folder with the one from ShortForge`);
    return 'same as this version';
  });

  // Files of your own are normal. Only what is missing or old among ours counts,
  // and a hook file of your own that leaves the guard out.
  let generated = false;
  for (const tool of TOOLS.filter((name) => existsSync(join(root, GENERATED[name])))) {
    run(`sync ${tool}`, () => {
      const { drift, conflicts, managed, unguarded, extendable } = sync(root, [tool], { check: true });
      const own = conflicts.length ? `your own, left alone: ${conflicts.join(', ')}` : '';
      // Nothing of ours here: settings of a tool that was never synced.
      if (!managed.length && (conflicts.length || extendable.length)) return own || `your own, not synced: ${extendable.join(', ')}`;
      generated = true;
      // ShortForge's own folder carries the hook files alone: the rest is missing
      // there until someone syncs it.
      const carried = existsSync(join(root, 'cli', 'lib', 'sync.mjs')) && managed.join() === GENERATED[tool];
      const old = carried ? drift.filter((path) => managed.includes(path)) : drift;
      if (old.length) throw new Error(`out of date: ${old.join(', ')}`);
      if (unguarded.length) {
        throw warning(`${unguarded.join(', ')} is yours and does not run the ShortForge guard, so ${tool} is not protected: add its hook entries to your file, or move the file and run "shortforge sync --tool ${tool}"`);
      }
      return own ? `up to date; ${own}` : 'up to date';
    });
  }
  if (!generated) {
    results.push({ level: 'warn', name: 'sync', detail: 'nothing generated yet: run "shortforge sync --tool ..."' });
  }
  return results;
}
