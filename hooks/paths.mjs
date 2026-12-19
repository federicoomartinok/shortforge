// What must not be lost, and how a word in a command becomes a real path.
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LITERAL_DOLLAR } from './parse.mjs';

const WINDOWS = process.platform === 'win32';

// Files only a person or ShortForge itself writes.
const APPROVAL = /(?:^|\/)approval\.json$/i;
const POLICY = /\/channel\/policy\.yaml$/i;
const LOG = /\/(?:work\/[^/]+|memory)\/actions\.log$/i;
// Held by "schedule" and "schedule run" while they write the logs.
const LOCK = /\/memory\/actions\.lock$/i;
export const PROTECTED_NAME = /approval\.json|policy\.yaml|actions\.lo(?:g|ck)/i;
const GENERATED = /\/work\/[^/]+\/(?:out|qa-input)(?:\/|$)/i;

// The stored connections live outside the project, in
// ~/.shortforge or SHORTFORGE_HOME. Nothing here reads, moves or writes them.
export const SECRET_NAME = /connections\.(?:enc|key|lock)|connections\.\*/i;
const secretHomes = () => [process.env.SHORTFORGE_HOME, join(homedir(), '.shortforge')].filter(Boolean).map(canonical);
const same = (path) => (WINDOWS ? path.toLowerCase() : path);

export function isSecret(path) {
  const full = canonical(path);
  if (/\/\.shortforge(?:\/|$)/i.test(full)) return true;
  return secretHomes().some((home) => same(full) === same(home)
    || (same(dirname(full)) === same(home) && /^(?:connections\.|keychain\.json)/i.test(basename(full))));
}
export const holdsSecrets = (full) => secretHomes().some((home) => existsSync(home) && same(home).startsWith(`${same(full).replace(/\/$/, '')}/`));

export const REASONS = {
  secret: 'The connection tokens belong to the human.',
  approval: 'approval.json is written only by "shortforge approve", after the owner says OK.',
  policy: 'channel/policy.yaml is changed by the human only.',
  log: 'actions.log is append-only and written by shortforge itself.',
  lock: 'memory/actions.lock is created and released by shortforge itself while it publishes.',
  generated: 'Files in work/<id>/out/ and qa-input/ are generated. Change the source and run shortforge render or qa-prep.',
  item: 'This is, holds or sits inside a work item with output, an approval, the publishing policy or an action log. Leave it to the human, or name only files outside it.',
  link: 'This goes through a link whose target cannot be resolved.',
  large: 'This folder is too big to check for protected files. Name the files or a smaller folder.',
  reaches: 'This folder holds a link into the project, and deleting it may follow the link. Leave it to the human.',
};

/** The real, comparable form of an absolute path: links followed, "/" only. */
export function canonical(path) {
  let head = resolve(path);
  const tail = [];
  while (!existsSync(head) && head !== dirname(head)) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  try {
    head = realpathSync.native(head);
  } catch {
    // A path we may not read keeps its spelling.
  }
  return spelled(join(head, ...tail));
}

/** The path as written, made absolute and comparable, with no link followed. */
function spelled(path) {
  const full = resolve(path).replaceAll('\\', '/');
  if (!WINDOWS) return full;
  // Windows ignores trailing dots and spaces, and "name::$DATA" is the file itself.
  return full.split('/').map((part, i) => (i === 0 || part === '..' ? part : part.replace(/:.*$/, '').replace(/[. ]+$/, ''))).join('/');
}

// A link whose target cannot be worked out could lead anywhere.
function brokenLink(path) {
  for (let head = resolve(path); head !== dirname(head); head = dirname(head)) {
    let link = false;
    try {
      link = lstatSync(head).isSymbolicLink();
      if (link) realpathSync(head);
    } catch (error) {
      if (link || !['ENOENT', 'ENOTDIR', 'EINVAL'].includes(error.code)) return true;
    }
  }
  return false;
}
// As written and as resolved: a "work" that is a link elsewhere is still "work".
const forms = (path) => [...new Set([spelled(path), canonical(path)])];

const isFolder = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
const hasOutput = (item) => ['out', 'qa-input'].some((name) => existsSync(`${item}/${name}`));
const insideItem = (path) => [...path.matchAll(/\/work\/[^/]+(?=\/|$)/gi)]
  .some((match) => hasOutput(path.slice(0, match.index + match[0].length)));

function namedReason(full) {
  if (APPROVAL.test(full)) return REASONS.approval;
  if (POLICY.test(full)) return REASONS.policy;
  if (LOG.test(full)) return REASONS.log;
  if (LOCK.test(full)) return REASONS.lock;
  return GENERATED.test(full) ? REASONS.generated : null;
}

/** Why writing this file is not allowed, or null. */
export function writeReason(path) {
  if (isSecret(path)) return REASONS.secret;
  return forms(path).map(namedReason).find(Boolean) ?? (brokenLink(path) ? REASONS.link : null);
}

// Wildcards share one allowance, so a hook never runs into its tool's timeout.
let deadline = Infinity;
const expanded = new Map();
export function budget(milliseconds) {
  deadline = Date.now() + milliseconds;
  expanded.clear();
}
const onTime = () => {
  if (Date.now() > deadline) throw new RangeError(REASONS.large);
};

const SKIP = new Set(['node_modules', '.git']);
const LIMIT = 50000;

/** Every entry below a folder, as [path, isFolder]. Throws when there are too many. */
export function* walk(folder, seen = { count: 0 }) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    if ((seen.count += 1) > LIMIT) throw new RangeError(REASONS.large);
    onTime();
    const path = `${folder.replace(/\/$/, '')}/${entry.name}`;
    // Links are followed only where one could stand for a protected folder.
    const linked = entry.isSymbolicLink() && (/^(?:work|channel|memory)$/i.test(entry.name) || /(?:^|\/)work$/i.test(folder)) && isFolder(path);
    yield [path, entry.isDirectory() || linked];
    if (entry.isDirectory() || linked) yield* walk(path, seen);
  }
}

const guards = (path) => APPROVAL.test(path) || POLICY.test(path) || LOG.test(path) || LOCK.test(path) || GENERATED.test(path);

// The nearest folder up that looks like a project. Never the home folder or
// above, which would take the temporary folder in.
const projectOf = (cwd) => {
  const start = canonical(cwd);
  const home = canonical(homedir());
  for (let dir = start; dir !== dirname(dir) && !within(home, dir); dir = dirname(dir).replaceAll('\\', '/')) {
    if (['.git', 'channel', 'work'].some((name) => existsSync(`${dir}/${name}`))) return dir;
  }
  return start;
};

// The projects a delete must not reach through a link: the one the command runs
// in, the one CLAUDE_PROJECT_DIR names, and the one these hooks are installed in.
// The last two keep counting after a "cd" into a clone; Codex may set no such
// variable, and there the hooks' own project is what is left.
const INSTALLED = fileURLToPath(new URL('..', import.meta.url));
let projects = [];
// The same folders as they were written, links and all.
let written = [];
function findProjects(cwd) {
  const home = canonical(homedir());
  const named = [process.env.CLAUDE_PROJECT_DIR, INSTALLED].filter(Boolean);
  written = [cwd, ...named].map(spelled);
  projects = [...new Set([projectOf(cwd), ...named.map(canonical).filter((dir) => !within(home, dir))])];
}

// In one of these projects, or holding it.
const reaches = (target, among) => among.some((project) => within(target, project) || within(project, target));

// The named path, or a folder on the way to it, is a link from outside a
// project, and what it names ends up in it. A link that the command's folder or
// a project is spelled through is how it is reached, not a way into it.
function throughLink(path) {
  const end = canonical(path);
  const reached = projects.filter((project) => reaches(end, [project]));
  if (!reached.length) return false;
  for (let head = resolve(path); head !== dirname(head); head = dirname(head)) {
    let link = false;
    try {
      link = lstatSync(head).isSymbolicLink();
    } catch {
      // Not there (a part of the name, or a wildcard): look further up.
    }
    if (!link || !isFolder(head) || written.some((folder) => within(folder, spelled(head)))) continue;
    const at = `${canonical(dirname(head))}/${basename(head)}`;
    if (reached.some((project) => !within(at, project))) return true;
  }
  return false;
}

// Windows PowerShell may delete through a link. Only for the projects a folder is
// outside of: inside one, links into it are ordinary. Every folder is looked into,
// node_modules too, and so is what a link leads to.
function reachesProject(folder, among, seen = { count: 0, followed: new Set() }) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((entry) => {
    if ((seen.count += 1) > LIMIT) throw new RangeError(REASONS.large);
    onTime();
    const path = `${folder.replace(/\/$/, '')}/${entry.name}`;
    if (entry.isDirectory()) return reachesProject(path, among, seen);
    if (!entry.isSymbolicLink() || !isFolder(path)) return false;
    const target = canonical(path);
    if (reaches(target, among)) return true;
    if (seen.followed.has(target)) return false;
    seen.followed.add(target);
    return reachesProject(target, among, seen);
  });
}

/** Why this path may not be deleted, moved or renamed: it is, holds or is inside a protected one. */
export function removalReason(path) {
  const all = forms(path);
  if (all.some((full) => isSecret(full) || holdsSecrets(full))) return REASONS.secret;
  const named = all.filter(guards).map(namedReason).find(Boolean);
  if (named) return named;
  if (all.some(insideItem)) return REASONS.item;
  if (brokenLink(path)) return REASONS.link;
  // Installed packages hold nothing of ours, and are too many to walk.
  const folders = all.filter((full) => isFolder(full) && !/\/node_modules$/i.test(full));
  try {
    for (const folder of folders) for (const [child] of walk(folder)) if (guards(child)) return REASONS.item;
    const linked = (full) => {
      const outside = projects.filter((project) => !within(full, project));
      return outside.length > 0 && isFolder(full) && reachesProject(full, outside);
    };
    if (throughLink(path) || all.some(linked)) return REASONS.reaches;
  } catch (error) {
    if (error instanceof RangeError) return error.message;
    throw error;
  }
  return null;
}

export class Unresolved extends Error {}

const SHORTFORGE_HOME = /^(?:\$\{SHORTFORGE_HOME\}|\$SHORTFORGE_HOME\b|\$env:SHORTFORGE_HOME\b|%SHORTFORGE_HOME%)/i;
const HOME = /^(?:~(?=$|[\\/])|\$\{HOME\}|\$HOME\b|\$env:(?:HOME|USERPROFILE)\b|%USERPROFILE%)/i;
const PWD = /^(?:\$\{PWD\}|\$PWD\b|\$env:PWD\b|%CD%)/i;
// The system's temporary folder, so it can be cleaned. $TEMP, ${TEMP},
// $env:TEMP and %TEMP% (also TMP and TMPDIR) are followed only when the line
// names them as a value and the project is neither inside nor above that folder.
// Without "env:" the name is a variable of bash only: to PowerShell it is empty.
const TEMP_NAMES = 'TMPDIR|TEMP|TMP';
const TEMPORARY = new RegExp(`^(?:\\$\\{(${TEMP_NAMES})\\}|\\$(${TEMP_NAMES})\\b|\\$\\{?env:(${TEMP_NAMES})\\b\\}?|%(${TEMP_NAMES})%)(?=$|/)`, 'i');
// PowerShell spellings, whose backslashes the bash reading would otherwise drop.
const TEMP_PATH = new RegExp(`(\\$env:(?:${TEMP_NAMES})\\b|\\$\\{env:(?:${TEMP_NAMES})\\}|%(?:${TEMP_NAMES})%)((?:\\\\[^\\s"'\`;&|<>()\\\\]*)+)`, 'gi');
const TEMP_MENTION = new RegExp(`(?<![A-Za-z0-9_])(?:${TEMP_NAMES})(?![A-Za-z0-9_])`, 'gi');

// A mention that only reads the variable, or is part of a path or a file name.
function onlyRead(line, { index, 0: name }) {
  const before = line.slice(0, index);
  const after = line.slice(index + name.length);
  if (/(?:\$\{?|\$\{?env:)$/i.test(before)) return !/^\}?\s*(?:<#[\s\S]*?#>\s*)*(?:[-+*/:]?=|,)/.test(after);
  if (before.endsWith('%')) return after.startsWith('%');
  return /(?:(?<!:[\\/]*)[\\/]|\.|\w-)$/.test(before);
}

// PowerShell and cmd ignore case in a variable name; bash does not.
const spelledName = ([, braced, plain, powershell, cmd]) => braced ?? plain ?? (powershell ?? cmd).toUpperCase();

let temporary = new Map();
let bashNames = false;

// A sourced script may give the variable any value.
const SOURCES = /(?:^|[;&|\n({]\s*)(?:\.|source)\s/;

const within = (path, folder) => `${same(path)}/`.startsWith(`${same(folder).replace(/\/$/, '')}/`);

/** Reads which temporary variables this line may use; returns the line ready to parse. */
export function temporaries(line, cwd, shell) {
  temporary = new Map();
  // On Windows a shell that does not say it is bash may be PowerShell.
  bashNames = shell === 'bash' || (!WINDOWS && shell !== 'powershell');
  findProjects(cwd);
  if (SOURCES.test(line) || ![...line.matchAll(TEMP_MENTION)].every((mention) => onlyRead(line, mention))) return line;
  const here = canonical(cwd);
  const home = canonical(homedir());
  for (const name of TEMP_NAMES.split('|')) {
    const value = process.env[name];
    if (!value || !(WINDOWS ? /^[a-z]:[\\/]/i : /^\//).test(value)) continue;
    const folder = canonical(value);
    if (dirname(folder) === folder || within(home, folder) || [here, ...projects].some((dir) => within(dir, folder) || within(folder, dir))) continue;
    temporary.set(name, value.replaceAll('\\', '/'));
  }
  return line.replace(TEMP_PATH, (match, variable, rest) => variable + rest.replaceAll('\\', '/'));
}

export function forgetTemporaries() {
  temporary = new Map();
  projects = [];
  written = [];
}

/**
 * Reads what a PowerShell will run. There "$TEMP" without "env:" is empty, unless
 * the shell that starts it filled it in first.
 */
export function inPowerShell(read) {
  const bash = bashNames;
  bashNames = false;
  try {
    return read();
  } finally {
    bashNames = bash;
  }
}

const VARIABLE = /\$[A-Za-z_{(@*#?!0-9]|%[A-Za-z_]\w*%/;
const WILD = /[*?[]/;

export const unquoted = (word) => word.replaceAll(LITERAL_DOLLAR, '$');

/** "a{b,c}" as bash expands it. */
export function braces(word, found = []) {
  const group = word.match(/(?<!\$)\{([^{}]*,[^{}]*)\}/);
  if (!group) return [...found, word];
  for (const option of group[1].split(',')) {
    found = braces(word.slice(0, group.index) + option + word.slice(group.index + group[0].length), found);
    if (found.length > 64) throw new Unresolved('too many brace combinations');
  }
  return found;
}

export function globRegExp(pattern, anyCase = WINDOWS) {
  const source = pattern.replace(/\[(!?)([^\]]*)\]|\*+|\?|[.+^${}()|\\[\]]/g, (match, not, set) => {
    if (set !== undefined) return `[${not ? '^' : ''}${set.replaceAll('\\', '\\\\')}]`;
    if (match.startsWith('*')) return '.*';
    return match === '?' ? '.' : `\\${match}`;
  });
  try {
    return new RegExp(`^${source}$`, anyCase ? 'i' : '');
  } catch {
    throw new Unresolved(`the pattern "${pattern}" cannot be read`);
  }
}

// Matches on the real filesystem. A pattern that matches nothing stays as written.
function expandGlob(path) {
  if (!expanded.has(path)) expanded.set(path, matches(path));
  return expanded.get(path);
}

function matches(path) {
  const parts = path.split('/');
  const first = parts.findIndex((part) => WILD.test(part));
  if (first < 0) return [path];
  let found = [parts.slice(0, first).join('/') || '/'];
  for (const [i, part] of parts.slice(first).entries()) {
    if (part === '') continue;
    const next = [];
    for (const base of found) {
      onTime();
      if (/^\*\*+$/.test(part)) {
        next.push(base);
        for (const [child, folder] of walk(base)) if (folder || first + i === parts.length - 1) next.push(child);
      } else if (!WILD.test(part)) {
        if (existsSync(`${base}/${part}`)) next.push(`${base}/${part}`);
      } else if (isFolder(base)) {
        const pattern = globRegExp(part);
        let names;
        try {
          names = readdirSync(base);
        } catch {
          continue; // a folder we may not list matches nothing, as in the shells
        }
        for (const name of names) {
          // Like the shells, a wildcard skips hidden names unless it starts with a dot.
          if (pattern.test(name) && (part.startsWith('.') || !name.startsWith('.'))) next.push(`${base}/${name}`);
        }
      }
    }
    if (next.length > LIMIT) throw new RangeError(REASONS.large);
    found = next;
  }
  return found.length ? found : [path];
}

/**
 * The absolute paths a word stands for, from any folder the command may be in.
 * "cwds" holds null when a "cd" could not be followed.
 */
export function targets(word, cwds) {
  const found = [];
  for (const option of braces(word)) {
    let text = option.replaceAll('\\', '/');
    let bases = cwds;
    let inside = null;
    const temp = text.match(TEMPORARY);
    const value = temp && (bashNames || !(temp[1] ?? temp[2])) && temporary.get(spelledName(temp));
    if (value) {
      text = value + text.slice(temp[0].length);
      // As written and as resolved: Windows may hold it as a short 8.3 name.
      inside = forms(value);
    } else if (process.env.SHORTFORGE_HOME && SHORTFORGE_HOME.test(text)) text = text.replace(SHORTFORGE_HOME, () => process.env.SHORTFORGE_HOME.replaceAll('\\', '/'));
    else if (HOME.test(text)) text = text.replace(HOME, () => homedir().replaceAll('\\', '/'));
    else if (PWD.test(text)) {
      text = text.replace(PWD, '').replace(/^\//, '') || '.';
    }
    if (VARIABLE.test(text) || text.includes('$()')) {
      throw new Unresolved(`"${unquoted(word)}" depends on a variable or a substitution`);
    }
    text = unquoted(text);
    // Git Bash and WSL spell C:\ as /c/ or /mnt/c/.
    if (WINDOWS) text = text.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?=\/|$)/i, '$1:/');
    if (isAbsolute(text)) bases = [''];
    for (const base of bases) {
      if (base === null) throw new Unresolved(`"${unquoted(word)}" is relative to a folder set by a "cd" that cannot be followed`);
      const full = resolve(base || '/', text).replaceAll('\\', '/');
      const expansion = expandGlob(full);
      // A temporary variable reaches what is below its folder, and nothing else.
      if (inside && !expansion.every((path) => forms(path).every((form) => inside.every((folder) => same(form) !== same(folder))
        && inside.some((folder) => within(form, folder))))) {
        throw new Unresolved(`"${unquoted(word)}" is not inside the temporary folder`);
      }
      found.push(...expansion);
    }
  }
  return found;
}
