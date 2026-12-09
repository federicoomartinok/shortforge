// What must not be lost, and how a word in a command becomes a real path.
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { LITERAL_DOLLAR } from './parse.mjs';

const WINDOWS = process.platform === 'win32';

// Files only a person or ShortForge itself writes.
const APPROVAL = /(?:^|\/)approval\.json$/i;
const POLICY = /\/channel\/policy\.yaml$/i;
const LOG = /\/(?:work\/[^/]+|memory)\/actions\.log$/i;
export const PROTECTED_NAME = /approval\.json|policy\.yaml|actions\.log/i;
const GENERATED = /\/work\/[^/]+\/(?:out|qa-input)(?:\/|$)/i;

// The approval key and the stored connections live outside the project, in
// ~/.shortforge or SHORTFORGE_HOME. Nothing here reads, moves or writes them.
export const SECRET_NAME = /connections\.(?:enc|key)|connections\.\*|approval\.key/i;
const secretHomes = () => [process.env.SHORTFORGE_HOME, join(homedir(), '.shortforge')].filter(Boolean).map(canonical);
const same = (path) => (WINDOWS ? path.toLowerCase() : path);

export function isSecret(path) {
  const full = canonical(path);
  if (/\/\.shortforge(?:\/|$)/i.test(full)) return true;
  return secretHomes().some((home) => same(full) === same(home)
    || (same(dirname(full)) === same(home) && /^(?:connections\.|approval\.key|keychain\.json)/i.test(basename(full))));
}
const holdsSecrets = (full) => secretHomes().some((home) => existsSync(home) && same(home).startsWith(`${same(full).replace(/\/$/, '')}/`));

export const REASONS = {
  secret: 'The approval key and the connection tokens belong to the human.',
  approval: 'approval.json is written by the human only.',
  policy: 'channel/policy.yaml is changed by the human only.',
  log: 'actions.log is append-only and written by shortforge itself.',
  generated: 'Files in work/<id>/out/ and qa-input/ are generated. Change the source and run shortforge render or qa-prep.',
  item: 'This is, holds or sits inside a work item with output, an approval, the publishing policy or an action log. Leave it to the human, or name only files outside it.',
  large: 'This folder is too big to check for protected files. Name the files or a smaller folder.',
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
  const full = join(head, ...tail).replaceAll('\\', '/');
  if (!WINDOWS) return full;
  // Windows ignores trailing dots and spaces, and "name::$DATA" is the file itself.
  return full.split('/').map((part, i) => (i === 0 || part === '..' ? part : part.replace(/:.*$/, '').replace(/[. ]+$/, ''))).join('/');
}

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

/** Why writing this file is not allowed, or null. */
export function writeReason(path) {
  const full = canonical(path);
  if (isSecret(full)) return REASONS.secret;
  if (APPROVAL.test(full)) return REASONS.approval;
  if (POLICY.test(full)) return REASONS.policy;
  if (LOG.test(full)) return REASONS.log;
  return GENERATED.test(full) ? REASONS.generated : null;
}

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
    const path = `${folder.replace(/\/$/, '')}/${entry.name}`;
    yield [path, entry.isDirectory()];
    if (entry.isDirectory()) yield* walk(path, seen);
  }
}

const guards = (path) => APPROVAL.test(path) || POLICY.test(path) || LOG.test(path) || GENERATED.test(path);

/** Why this path may not be deleted, moved or renamed: it is, holds or is inside a protected one. */
export function removalReason(path) {
  const full = canonical(path);
  if (isSecret(full) || holdsSecrets(full)) return REASONS.secret;
  if (guards(full)) return writeReason(full);
  if (insideItem(full)) return REASONS.item;
  // Installed packages hold nothing of ours, and are too many to walk.
  if (!isFolder(full) || /\/node_modules$/i.test(full)) return null;
  try {
    for (const [child] of walk(full)) if (guards(child)) return REASONS.item;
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
  const parts = path.split('/');
  const first = parts.findIndex((part) => WILD.test(part));
  if (first < 0) return [path];
  let matches = [parts.slice(0, first).join('/') || '/'];
  for (const [i, part] of parts.slice(first).entries()) {
    if (part === '') continue;
    const next = [];
    for (const base of matches) {
      if (/^\*\*+$/.test(part)) {
        next.push(base);
        for (const [child, folder] of walk(base)) if (folder || first + i === parts.length - 1) next.push(child);
      } else if (!WILD.test(part)) {
        if (existsSync(`${base}/${part}`)) next.push(`${base}/${part}`);
      } else if (isFolder(base)) {
        const pattern = globRegExp(part);
        for (const name of readdirSync(base)) {
          // Like the shells, a wildcard skips hidden names unless it starts with a dot.
          if (pattern.test(name) && (part.startsWith('.') || !name.startsWith('.'))) next.push(`${base}/${name}`);
        }
      }
    }
    if (next.length > LIMIT) throw new Unresolved('the pattern matches too many files');
    matches = next;
  }
  return matches.length ? matches : [path];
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
    if (process.env.SHORTFORGE_HOME && SHORTFORGE_HOME.test(text)) text = text.replace(SHORTFORGE_HOME, () => process.env.SHORTFORGE_HOME.replaceAll('\\', '/'));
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
      found.push(...expandGlob(full));
    }
  }
  return found;
}
