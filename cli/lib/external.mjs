// Every action on a network (upload, publish, schedule, reply) moves through
//   planned -> submitted -> confirmed, or unknown (no clear answer), or failed
//   (the network refused it, or a lookup proved it is not there).
// An unknown action is looked up on the network before anything is sent again.
// The states live in actions.log, one line per transition.
import { createHash } from 'node:crypto';
import { redact } from '../../providers/redact.mjs';
import { cleanUrl, logAction, readActions } from './actions.mjs';
import { loadValidators } from './schemas.mjs';

export const MAX_ATTEMPTS = 3;
// A 4xx says the request was not accepted, except these, which may follow one
// that was: a request timeout, a conflict (already there?) and "too early".
const AMBIGUOUS = new Set([408, 409, 425]);

/**
 * The same action always gets the same key, on any computer. A provider sends it
 * as the idempotency key, or writes it where find() can search for it.
 */
export function actionKey({ id, videoSha256, network, action = 'publish', target = '' }) {
  const parts = [id, videoSha256, network, ...(action === 'publish' ? [] : [action, target])];
  return `sf-${createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32)}`;
}

// Lines written before actions had a key: what was sent then carries none, so a
// lookup cannot find it. Whatever they said, a person has to settle them.
const LEGACY = new Set(['ok', 'sending', 'unknown', 'failed', 'not-published']);

function normalize(line) {
  if (line.key && line.state) return line;
  if (line.key || !line.videoSha256 || !line.id || !LEGACY.has(line.result)) return null;
  return { ...line, key: actionKey(line), state: 'unknown', legacy: true };
}

/** The current state of each action of this kind on this network, by key. */
export function attempts(root, network, action = 'publish') {
  const found = new Map();
  for (const raw of readActions(root)) {
    if (raw.network !== network || raw.action !== action) continue;
    const line = normalize(raw);
    if (!line) continue;
    const last = found.get(line.key) ?? { count: 0 };
    // Confirmed is final.
    if (last.state === 'confirmed') continue;
    found.set(line.key, {
      action,
      network,
      id: line.id,
      key: line.key,
      videoSha256: line.videoSha256,
      state: line.state,
      legacy: Boolean(line.legacy),
      // A person said it is not there, and nothing happened since.
      cleared: line.reset === true,
      // Failed by a clear refusal: nothing reached the network.
      refused: line.state === 'failed' && line.refused === true,
      who: line.who,
      url: line.url,
      submittedAt: line.state === 'submitted' ? line.at : last.submittedAt,
      // How many times it was sent since a person last allowed more.
      count: line.reset ? 0 : last.count + (line.state === 'submitted' ? 1 : 0),
    });
  }
  return found;
}

/**
 * An earlier attempt was sent so recently that "not listed" proves nothing yet.
 * No declared settle time means it never does.
 */
export const tooSoon = (attempt, settleMs) => Boolean(attempt?.submittedAt) && !attempt.refused
  && !(Date.now() - Date.parse(attempt.submittedAt) >= settleMs);

/** It may be on the network, and nothing has settled it. */
export const unresolved = (attempt) => ['submitted', 'unknown'].includes(attempt?.state);

let validate;
export function transition(root, { who, action, network, id, key, videoSha256, state, url, detail, reset, refused }) {
  const line = { who, action, network, id, key, videoSha256, state, url: url && cleanUrl(url), detail: detail && redact(detail), reset, refused: refused || undefined };
  validate ??= loadValidators()['action-state'];
  const record = JSON.parse(JSON.stringify({ at: new Date().toISOString(), ...line }));
  if (!validate(record)) throw new Error(`invalid action state: ${validate.errors.map((e) => `${e.instancePath} ${e.message}`).join('; ')}`);
  logAction(root, line);
}

/**
 * Sends once. send(key) resolves to { remoteId, url }. The result is confirmed,
 * failed or unknown, never "try again".
 */
export async function submit(root, base, send) {
  transition(root, { ...base, state: 'planned' });
  // Logged before sending, so a crash leaves a trace of the attempt.
  transition(root, { ...base, state: 'submitted' });
  try {
    const sent = await send(base.key);
    if (!sent?.remoteId) throw new Error('the answer did not say what was created');
    const url = cleanUrl(sent.url);
    transition(root, { ...base, state: 'confirmed', url });
    return { state: 'confirmed', remoteId: redact(sent.remoteId), url };
  } catch (error) {
    // Refused before sending (a local check, a quota cap), or by the network.
    const refused = error.notSent === true || (error.status >= 400 && error.status < 500 && !AMBIGUOUS.has(error.status));
    const state = refused ? 'failed' : 'unknown';
    const detail = redact(error.message);
    transition(root, { ...base, state, detail, refused });
    return { state, detail };
  }
}

/**
 * Looks an unresolved action up. find(key) resolves to { found: true, remoteId,
 * url }, or { found: false } only when the network proves it is not there. A
 * network may take `settleMs` to list what it received: before that, "not found"
 * proves nothing.
 */
export async function reconcile(root, attempt, { find, settleMs, who = 'scheduler' }) {
  const { action, network, id, key, videoSha256 } = attempt;
  const base = { who, action, network, id, key, videoSha256 };
  const unknown = (detail) => {
    if (attempt.state !== 'unknown') transition(root, { ...base, state: 'unknown', detail });
    return { state: 'unknown', detail: redact(detail) };
  };
  if (!find) return unknown(`${network} cannot be searched`);
  let answer;
  try {
    answer = await find(key);
  } catch (error) {
    return unknown(`the lookup failed: ${error.message}`);
  }
  if (answer?.found === true && answer.remoteId) {
    const url = cleanUrl(answer.url);
    transition(root, { ...base, state: 'confirmed', url, detail: 'found by lookup' });
    return { state: 'confirmed', remoteId: redact(answer.remoteId), url };
  }
  if (answer?.found !== false) return unknown(answer?.detail ?? 'the lookup could not tell');
  if (attempt.legacy) return unknown('it was sent without a key, so a lookup cannot rule it out');
  // The network says it failed (a processing failure): nothing to wait for.
  if (answer.refused) {
    transition(root, { ...base, state: 'failed', detail: answer.detail ?? 'lookup: failed on the network', refused: true });
    return { state: 'failed' };
  }
  // No settle time declared means absence is never proof.
  if (!(Date.now() - Date.parse(attempt.submittedAt) >= settleMs)) return unknown('not listed yet, which is too soon to be sure');
  transition(root, { ...base, state: 'failed', detail: 'lookup: not on the network' });
  return { state: 'failed' };
}
