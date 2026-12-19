// memory/decisions.md is append-only. Adding lines is fine. A decision that was
// replaced is struck through with ~~ and says "replaced by ...". Rewriting or
// deleting an old entry, or deleting, moving or overwriting the file, is blocked.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ALLOW, block, runIfMain } from './lib.mjs';

// Only memory/decisions.md of this project, however the path is written (relative,
// with .., absolute, or after a cd). Not copies such as decisions.md.bak or
// decisions.md-old, and not a decisions.md in another folder (templates/, evals/cases/).
const NAMED = /[^\s"'`|;&<>()=]*decisions\.md(?![\w.-])/gi;
const REASON = 'memory/decisions.md is append-only. Add a new line at the end. To correct a decision, strike it through with ~~ and write "replaced by ..."; do not delete or rewrite old entries.';

const isTarget = (cwd, dir, path) => {
  const where = resolve(dir, String(path).replaceAll('\\', '/')).replaceAll('\\', '/').toLowerCase();
  return where === resolve(cwd, 'memory', 'decisions.md').replaceAll('\\', '/').toLowerCase();
};

const bare = (text) => String(text ?? '').replace(/~~/g, '');
const lines = (text) => bare(text).replace(/\r\n/g, '\n').split('\n');

// Every old line must still be there, in order, possibly with ~~ added and text appended.
function keepsEveryLine(before, after) {
  const next = lines(after);
  let at = 0;
  for (const old of lines(before)) {
    while (at < next.length && !next[at].startsWith(old)) at++;
    if (at >= next.length) return false;
    at++;
  }
  return true;
}

// A patch: its lines must be only additions, or a removed line that comes back struck through.
function patchOk(patch, cwd) {
  const pathOf = (text) => String(text).replace(/^(\w+ File|Move to):\s*/i, '').trim();
  const sections = String(patch).split(/^[^\S\r\n]*\*\*\*[^\S\r\n]+/m).slice(1).map((s) => s.replace(/\r/g, '')).filter((s) => {
    const [header, ...body] = s.split('\n');
    return isTarget(cwd, cwd, pathOf(header)) || body.some((l) => /^Move to:/i.test(l) && isTarget(cwd, cwd, pathOf(l)));
  });
  // A "*** Move to:" line is a section of its own: with the file in the patch, it moves it.
  const moves = String(patch).split(/\r?\n/).some((l) => /^[^\S\r\n]*\*\*\*[^\S\r\n]+Move to:/i.test(l));
  if (moves && sections.length) return false;
  return sections.every((section) => {
    const [header, ...body] = section.split('\n');
    if (/^(Delete File|Move to):/i.test(header) || body.some((l) => /^Move to:/i.test(l))) return false;
    const added = body.filter((l) => l.startsWith('+')).map((l) => bare(l.slice(1)));
    return body.filter((l) => l.startsWith('-')).every((l) => added.some((a) => a.startsWith(bare(l.slice(1)))));
  });
}

// What a shell command can do to the file: write over it, truncate, remove, move, edit in place.
const WRITES = [
  /(?<![>\d])>\|?\s*["']?[^\s"'|;&<>]*decisions\.md(?![\w.-])/i,
  /(^|\s)(rm|del|erase|ri|rd|rmdir|remove-item|mv|move|mi|move-item|ren|rename|rni|rename-item|clear-content|clc|truncate|shred|unlink|set-content|sc)(\s|$)/i,
  /\bsed\b[^|]*\s-[a-z]*i/i,
  /\b(perl|ruby)\b[^|]*\s-[a-z]*i/i,
  /\bgit\s+(checkout|restore|reset|rm|stash|clean|mv)\b/i,
  /writeFile(Sync)?\b|WriteAllText|WriteAllLines|WriteAllBytes|open\([^)]*['"][wx]\+?b?['"]/i,
];
const COPY_TO = /(^|\s)(cp|copy|copy-item|cpi|xcopy|robocopy|install)(\s|$)/i;
const OUT_FILE = /(^|\s)(out-file|tee|tee-object)(\s|$)/i;
const APPENDS = /(\s-append\b|\s-a\b|\s-ap\b)/i;
// cd memory, pushd memory, Set-Location memory: later parts run from there.
const CD = /^\s*[({]?\s*(?:cd|chdir|pushd|set-location|sl)\s+(?:-\w+\s+)?["']?([^\s"']+)["']?\s*[)}]?\s*$/i;

function shellBlocks(command, cwd) {
  let dir = cwd;
  const parts = command.replace(/\\/g, '/').split(/[;|&\n]+/).filter((part) => {
    const cd = CD.exec(part);
    if (cd) { dir = resolve(dir, cd[1]); return false; }
    return (part.match(NAMED) ?? []).some((name) => isTarget(cwd, dir, name));
  });
  return parts.some((part) => {
    const appends = />>\s*["']?[^\s"'|;&<>]*decisions\.md/i.test(part);
    if (WRITES.some((re, i) => re.test(part) && !(i === 0 && appends))) return true;
    if (OUT_FILE.test(part) && !APPENDS.test(part)) return true;
    return COPY_TO.test(part) && /decisions\.md["']?\s*$/i.test(part.trim());
  });
}

export function check({ event, cwd = process.cwd(), command = '', paths = [], content, edits, patch, deletes = false }) {
  if (event === 'pre-shell') return shellBlocks(command, cwd) ? block(REASON) : ALLOW;
  if (event !== 'pre-write') return ALLOW;
  const named = paths.filter((p) => isTarget(cwd, cwd, p));
  if (!named.length && patch === undefined) return ALLOW;
  if (deletes && named.length) return block(REASON);
  if (patch !== undefined) return patchOk(patch, cwd) ? ALLOW : block(REASON);
  for (const path of named) {
    const file = resolve(cwd, path);
    if (edits) {
      // Apply the edits, then every old line must survive: only ~~ around it or text after it.
      if (edits.some((e) => e.old === undefined || e.new === undefined)) return block(REASON);
      if (!existsSync(file)) continue;
      const before = readFileSync(file, 'utf8');
      let after = before;
      for (const e of edits) {
        const at = after.indexOf(e.old);
        if (at >= 0) after = after.slice(0, at) + e.new + after.slice(at + e.old.length);
      }
      if (!keepsEveryLine(before, after)) return block(REASON);
    } else if (content !== undefined) {
      if (existsSync(file) && !keepsEveryLine(readFileSync(file, 'utf8'), content)) return block(REASON);
    } else if (existsSync(file)) {
      return block(REASON); // a write whose effect cannot be read
    }
  }
  return ALLOW;
}

await runIfMain(import.meta.url, check);
