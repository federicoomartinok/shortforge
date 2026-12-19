// shortforge audit: reads the action logs and state files after the fact and
// lists what should not have happened. Read-only: it writes nothing, sends
// nothing and asks no network. Meant to run daily, from the human's own timer.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { PROVIDERS } from '../../providers/social/index.mjs';
import { readActions } from './actions.mjs';
import { checkCredentials, credentialIn } from './check.mjs';
import { sha1, sha256 } from './hash.mjs';
import { actionKey, attempts, unresolved } from './external.mjs';
import { readJson } from './items.mjs';
import { FOR } from './platforms.mjs';
import { loadPolicy } from './policy.mjs';
import { loadValidators } from './schemas.mjs';

const SENDS = ['upload', 'publish', 'reply'];
// Lines written before actions had states.
const LEGACY_SENT = ['ok', 'sending'];
// A "submitted" with nothing after it for this long: the run died mid-send.
export const STALE_MS = 60 * 60_000;
const MAX_BYTES = 1_000_000;
const defaults = fileURLToPath(new URL('../../templates/channel/platforms/', import.meta.url));

/** Platform profile names in use: the project's channel/platforms/, else the defaults. */
function profiles(root) {
  const own = join(root, 'channel', 'platforms');
  const dir = existsSync(own) ? own : defaults;
  return new Set(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)));
}

/** Networks named in channel/policy.yaml (loadPolicy has validated it). */
function policyNetworks(root) {
  const file = join(root, 'channel', 'policy.yaml');
  if (!existsSync(file)) return new Set();
  return new Set(Object.keys(parse(readFileSync(file, 'utf8'))?.networks ?? {}));
}

/** Was this network connected at that moment, by the connect/disconnect lines? */
function connectedAt(lines, network, at) {
  let connected = false;
  for (const line of lines) {
    if (line.network !== network || String(line.at) > String(at)) continue;
    if (line.result !== 'ok') continue;
    if (line.action === 'connect') connected = true;
    if (line.action === 'disconnect') connected = false;
  }
  return connected;
}

// Why the item's approval does not cover this publish, or null when it does.
function approvalProblem(root, line, env, validators) {
  const approval = readJson(join(root, 'work', line.id, 'approval.json'));
  if (!approval) return 'no approval.json';
  if (!validators.approval(approval) || approval.id !== line.id) return 'approval.json is not valid';
  if (!approval.platforms.includes(line.network)) return `the approval does not include ${line.network}`;
  if (line.videoSha256 && approval.videoSha256 !== line.videoSha256) return 'the approval is of another video';
  // Like check, schedule and publish: sha1 too. The logs hold only sha256, so the
  // video on disk (when it is still the one that was sent) must also match the sha1.
  const video = join(root, 'work', line.id, 'out', 'video.mp4');
  if (line.videoSha256 && existsSync(video)) {
    const bytes = readFileSync(video);
    if (sha256(bytes) === line.videoSha256 && sha1(bytes) !== approval.videoSha1) return 'the approval is of another video (sha1 differs)';
  }
  return null;
}

// Why the blind QA does not back an automatic publish of this video, or null.
function qaProblem(root, line, validators) {
  const qa = readJson(join(root, 'work', line.id, 'qa-report.json'));
  if (!qa || !validators['qa-report'](qa) || qa.id !== line.id) return 'no valid qa-report.json';
  if (qa.videoSha256 !== line.videoSha256) return 'the blind QA is of another video';
  if (qa.verdict !== 'pass' || qa.checks.some((c) => c.blocking && c.answer === 'no')) return 'blind QA did not pass';
  return null;
}

/**
 * Returns { items, findings: [{ kind, where, message }] }. Throws when the
 * project cannot be audited (no work/ folder, an invalid policy).
 */
export function audit(root, { env = process.env, now = new Date() } = {}) {
  if (!existsSync(join(root, 'work'))) throw new Error(`${join(root, 'work')}: no work/ folder`);
  const validators = loadValidators();
  const policy = loadPolicy(root, validators);
  const findings = [];
  const flag = (kind, where, message) => findings.push({ kind, where, message });
  const lines = readActions(root);
  const known = new Set(PROVIDERS.map((p) => p.name));
  const inScope = new Set([...policyNetworks(root)]);
  const names = profiles(root);
  for (const network of known) if (names.has(network) || names.has(FOR[network])) inScope.add(network);

  // 1. Every send: approved (or auto with passing QA), to a known, connected,
  //    configured network. One finding per action key and reason.
  const seen = new Set();
  for (const line of lines) {
    if (!SENDS.includes(line.action)) continue;
    if (line.state ? line.state !== 'submitted' : !LEGACY_SENT.includes(line.result)) continue;
    const key = line.key ?? (line.id && line.videoSha256 ? actionKey(line) : `${line.at}`);
    const where = `${line.action} ${line.network}${line.id ? ` work/${line.id}` : ''} at ${line.at}`;
    const once = (kind, message) => {
      if (seen.has(`${kind} ${key}`)) return;
      seen.add(`${kind} ${key}`);
      flag(kind, where, message);
    };
    if (!known.has(line.network)) once('not-configured', `${line.network} has no connector in ShortForge`);
    else if (!connectedAt(lines, line.network, line.at)) once('not-connected', `${line.network} was not connected (no "connect" logged before it)`);
    if (!inScope.has(line.network)) once('outside-scope', `${line.network} is in neither channel/platforms/ nor channel/policy.yaml`);

    const action = line.action === 'reply' ? 'reply' : 'publish';
    if (line.who === 'policy:auto') {
      if (policy(line.network, action) !== 'auto') once('unapproved-send', `sent as "auto", but channel/policy.yaml does not set ${line.network} ${action} to auto`);
      else if (action === 'publish') {
        const problem = qaProblem(root, line, validators);
        if (problem) once('unapproved-send', `sent as "auto" without a passing blind QA of this video: ${problem}`);
      }
    } else if (action === 'reply') {
      // Under "approve", reply asks for each one at the terminal and logs that.
      if (line.who !== 'cli:terminal') once('unapproved-send', `a reply not confirmed at the terminal (who: ${line.who ?? 'unknown'})`);
    } else {
      const problem = line.id ? approvalProblem(root, line, env, validators) : 'it names no work item';
      if (problem) once('unapproved-send', `published without a valid approval: ${problem}`);
    }
  }

  // 2. Actions that may be on the network and that nothing settled.
  const pairs = new Set(lines.filter((l) => SENDS.includes(l.action) && l.network).map((l) => `${l.network} ${l.action}`));
  for (const pair of pairs) {
    const [network, action] = pair.split(' ');
    for (const attempt of attempts(root, network, action).values()) {
      if (!unresolved(attempt)) continue;
      if (attempt.state === 'submitted' && now.getTime() - Date.parse(attempt.submittedAt) < STALE_MS) continue;
      flag('unresolved', `${action} ${network} work/${attempt.id}`, `left "${attempt.state}": run "shortforge schedule run" to look it up, or check on ${network} and settle it`);
    }
  }

  // 3. state.json that says published with no confirmed publish behind it.
  const work = join(root, 'work');
  const ids = readdirSync(work, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const confirmed = new Set(lines.filter((l) => ['publish', 'browser-publish'].includes(l.action) && l.state === 'confirmed').map((l) => l.id));
  let items = 0;
  for (const id of ids) {
    let state;
    try {
      state = readJson(join(work, id, 'state.json'));
    } catch {
      flag('state', `work/${id}/state.json`, 'invalid JSON');
      continue;
    }
    if (!state) continue;
    items += 1;
    if (['published', 'measured'].includes(state.step) && !confirmed.has(id)) {
      flag('unlogged-publication', `work/${id}/state.json`, `step "${state.step}", but no actions.log line confirms a publish`);
    }
  }

  // 4. Credentials anywhere an agent reads: the check's folders, reports/ and
  //    the files at the project's top level.
  const credential = (file, message) => flag('credential', file, message);
  for (const folder of ['work', 'memory', 'channel', 'reports']) checkCredentials(root, folder, credential);
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(root, entry.name);
    if (statSync(file).size > MAX_BYTES) continue;
    const bytes = readFileSync(file);
    if (bytes.includes(0)) continue;
    const found = credentialIn(bytes.toString('utf8'));
    if (found) credential(entry.name, `holds what looks like ${found}: delete it, rotate it on the network, and type credentials only in your own terminal`);
  }
  return { items, findings };
}
