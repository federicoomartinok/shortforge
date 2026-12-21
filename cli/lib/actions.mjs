// Append-only record of what was done on a network. One JSON object per line,
// in memory/actions.log and, for a work item, also in work/<id>/actions.log.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { redact } from '../../providers/redact.mjs';

const SECRET_PARAM = /token|secret|key|code|sig|auth|password/i;

/** A link with no user, password, fragment or credential-like parameter. */
export function cleanUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (!/^https?:$/.test(url.protocol)) return undefined;
  url.username = '';
  url.password = '';
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) if (SECRET_PARAM.test(name)) url.searchParams.delete(name);
  return redact(url.href);
}

export function logAction(root, { who, action, network, id, key, state, result, url, detail, videoSha256, reset, refused }, now = new Date()) {
  const clean = (value) => (value === undefined ? undefined : redact(value));
  const line = `${JSON.stringify({
    at: now.toISOString(), who: clean(who), action, network, id, key, state, result, url: url && cleanUrl(url), detail: clean(detail), videoSha256, reset, refused,
  })}\n`;
  const files = [join(root, 'memory', 'actions.log'), ...(id ? [join(root, 'work', id, 'actions.log')] : [])];
  for (const file of files) {
    mkdirSync(dirname(file), { recursive: true });
    // A line cut short by a crash must not swallow the next one.
    const cut = existsSync(file) && !/(^|\n)$/.test(readFileSync(file, 'utf8'));
    appendFileSync(file, cut ? `\n${line}` : line);
  }
}

/**
 * Every line of memory/actions.log and of each work/<id>/actions.log, in time
 * order: losing one of the files does not lose what happened.
 */
export function readActions(root) {
  const work = join(root, 'work');
  const items = existsSync(work) ? readdirSync(work, { withFileTypes: true }).filter((e) => e.isDirectory()) : [];
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
  const lines = read(join(root, 'memory', 'actions.log'));
  // Add what only the item logs have. Matched one to one: two equal lines in the
  // same millisecond are two events.
  const unmatched = new Map();
  for (const line of lines) unmatched.set(line, (unmatched.get(line) ?? 0) + 1);
  for (const line of items.flatMap((e) => read(join(work, e.name, 'actions.log')))) {
    if (unmatched.get(line)) unmatched.set(line, unmatched.get(line) - 1);
    else lines.push(line);
  }
  return lines.flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  }).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// What the logs already say about this video on this network, under any item.
export function earlierOn(projectDir, network, videoSha256) {
  // Uploads only: a reply to a comment says nothing about where the video is.
  const lines = readActions(projectDir).filter((line) => ['publish', 'browser-publish'].includes(line.action)
    && line.network === network && line.videoSha256 === videoSha256);
  let found = lines.filter((line) => ['scheduled', 'confirmed'].includes(line.state));
  // With neither, an upload whose end is not known may still be there. A failed
  // one is not.
  if (!found.length && ['submitted', 'unknown'].includes(lines.at(-1)?.state)) found = [lines.at(-1)];
  if (!found.length) return null;
  const { state, at } = found.at(-1);
  const since = lines.slice(lines.lastIndexOf(found.at(-1)) + 1).findLast((line) => ['failed', 'unknown'].includes(line.state))?.state;
  const latest = (key) => found.findLast((line) => line[key])?.[key];
  return { state, at, since: since ?? null, url: latest('url') ?? null, detail: latest('detail') ?? null };
}
