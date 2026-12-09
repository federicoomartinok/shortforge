// Append-only record of what was done on a network. One JSON object per line,
// in memory/actions.log and, for a work item, also in work/<id>/actions.log.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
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

export function logAction(root, { who, action, network, id, key, state, result, url, detail, videoSha256, reset }, now = new Date()) {
  const clean = (value) => (value === undefined ? undefined : redact(value));
  const line = `${JSON.stringify({
    at: now.toISOString(), who: clean(who), action, network, id, key, state, result, url: url && cleanUrl(url), detail: clean(detail), videoSha256, reset,
  })}\n`;
  const files = [join(root, 'memory', 'actions.log'), ...(id ? [join(root, 'work', id, 'actions.log')] : [])];
  for (const file of files) {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, line);
  }
}

export function readActions(root) {
  const file = join(root, 'memory', 'actions.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}
