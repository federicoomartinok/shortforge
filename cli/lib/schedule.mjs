// Local scheduler. "schedule" only writes a request; every gate is applied when
// it runs, so editing schedule.json grants nothing.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { redact } from '../../providers/redact.mjs';
import { socialProvider } from '../../providers/social/index.mjs';
import { tokenStore } from '../../providers/social/store.mjs';
import { cleanUrl, logAction, readActions } from './actions.mjs';
import { checkWork } from './check.mjs';
import { itemIds, readJson } from './items.mjs';
import { withLock } from './lock.mjs';
import { loadPolicy } from './policy.mjs';
import { workItem } from './render.mjs';
import { loadValidators } from './schemas.mjs';
import { sealProblem } from './seal.mjs';

// A time without a zone would mean a different moment on another computer.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const scheduleFile = (root, id) => join(root, 'work', id, 'schedule.json');

function readSchedule(root, id, validators) {
  const data = readJson(scheduleFile(root, id));
  if (data && (!validators.schedule(data) || data.id !== id)) throw new Error(`work/${id}/schedule.json is not valid: see "shortforge check"`);
  return data;
}

const save = (root, data) => writeFileSync(scheduleFile(root, data.id), `${JSON.stringify(data, null, 2)}\n`);

const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The last thing logged about sending each video to this network. */
function attempts(root, network) {
  const last = new Map();
  for (const a of readActions(root)) {
    if (a.action !== 'publish' || a.network !== network || !a.videoSha256) continue;
    if (last.get(a.videoSha256)?.result !== 'ok') last.set(a.videoSha256, a);
  }
  return last;
}

// Sent, or about to be, with no answer: it may be on the network.
const unconfirmed = (attempt) => ['sending', 'unknown'].includes(attempt?.result);

async function askAtTerminal(question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('an earlier attempt may have arrived: run this yourself in an interactive terminal to confirm that it did not');
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

export async function schedule(root, id, { at, network, env = process.env, ask = askAtTerminal } = {}) {
  const dir = workItem(root, id);
  socialProvider(network);
  const time = ISO.test(at ?? '') ? new Date(at) : null;
  if (!time || Number.isNaN(time.getTime())) throw new Error('--at needs an ISO time with a zone, for example 2027-01-31T18:00:00-03:00');
  const policy = loadPolicy(root)(network, 'publish');
  // The same lock as "schedule run", which writes this file while it sends.
  return withLock(env, async () => {
    const data = readSchedule(root, id, loadValidators()) ?? { id, entries: [] };
    if (data.entries.some((e) => e.network === network && e.status === 'done')) {
      throw new Error(`work/${id} is already "done" on ${network}: see work/${id}/actions.log`);
    }
    const video = join(dir, 'out', 'video.mp4');
    const sha = existsSync(video) ? digest(video) : null;
    const open = [...attempts(root, network).values()].filter((a) => unconfirmed(a) && (a.id === id || a.videoSha256 === sha));
    if (open.length) {
      const answer = await ask(`An earlier attempt to send work/${id} to ${network} got no answer. Look on ${network}.\nIf the video is NOT there, type "not there": `);
      if (answer.trim().toLowerCase() !== 'not there') throw new Error('not scheduled');
      for (const a of open) logAction(root, { who: 'cli', action: 'publish', network, id: a.id, result: 'not-published', videoSha256: a.videoSha256 });
    }
    const entry = { network, at: time.toISOString(), status: 'pending' };
    data.entries = [...data.entries.filter((e) => e.network !== network), entry];
    save(root, data);
    logAction(root, { who: 'cli', action: 'schedule', network, id, result: 'ok', detail: `at ${entry.at}` });
    return { ...entry, policy };
  });
}

/**
 * Why this item may not be published now, or what to publish. The video is read
 * once: the bytes that were verified are the bytes that are sent.
 */
function gate(root, id, network, { policy, env, check, validators }) {
  const dir = join(root, 'work', id);
  const state = readJson(join(dir, 'state.json'));
  if (state?.step === 'discarded') return { wait: 'the item was discarded' };
  if (state?.blocked) return { wait: `the item is blocked: ${state.blocked}` };
  const file = join(dir, 'out', 'video.mp4');
  if (!existsSync(file)) return { wait: 'there is no rendered video' };
  const video = readFileSync(file);
  const sha = createHash('sha256').update(video).digest('hex');

  const { errors, notes } = check(root, { env });
  const failed = errors.find((e) => e.startsWith(`work/${id}/`));
  if (failed) return { wait: `"shortforge check" fails: ${failed}` };
  if (notes.some((n) => n.startsWith(`work/${id}: silent draft`))) return { wait: 'a silent draft is never published' };
  // check read the file again: a render in between would have it check other bytes.
  if (digest(file) !== sha) return { wait: 'the video changed while it was being checked' };

  let who = 'policy:auto';
  if (policy(network, 'publish') === 'auto') {
    // "auto" skips your approval, never the blind review of this exact video.
    const qa = readJson(join(dir, 'qa-report.json'));
    if (!qa || !validators['qa-report'](qa) || qa.id !== id) return { wait: '"auto" needs a valid qa-report.json (blind QA)' };
    if (qa.videoSha256 !== sha) return { wait: 'the blind QA report is not about this video' };
    if (qa.verdict !== 'pass' || qa.checks.some((c) => c.blocking && c.answer === 'no')) return { wait: 'blind QA rejected this video' };
  } else {
    const approval = readJson(join(dir, 'approval.json'));
    if (!approval) return { wait: `needs your approval: shortforge approve ${id} --platforms ${network} --by <your name>` };
    if (!validators.approval(approval) || approval.id !== id) return { wait: 'approval.json is not valid' };
    const forged = sealProblem(approval, env);
    if (forged) return { wait: `approval.json ${forged}` };
    if (approval.videoSha256 !== sha) return { wait: 'the video changed after approval' };
    if (!approval.platforms.includes(network)) return { wait: `the approval does not include ${network}` };
    who = approval.approvedBy;
  }
  const attempt = attempts(root, network).get(sha);
  if (attempt?.result === 'ok') return { wait: `this video was already published on ${network}` };
  if (unconfirmed(attempt)) return { wait: `an earlier attempt got no answer: look on ${network}, then schedule it again` };
  return { video, sha, who };
}

export async function runDue(root, {
  env = process.env, now = new Date(), check = checkWork,
  store = tokenStore({ env, projectDir: root }), providerFor = socialProvider,
} = {}) {
  return withLock(env, async () => {
    const validators = loadValidators();
    const policy = loadPolicy(root, validators);
    const results = [];
    for (const id of itemIds(root)) {
      let data;
      try {
        data = readSchedule(root, id, validators);
      } catch (error) {
        results.push({ id, network: '-', status: 'failed', detail: redact(error.message) });
        continue;
      }
      for (const entry of data?.entries ?? []) {
        const result = (status, detail, url) => results.push({ id, network: entry.network, status, detail, url });
        if (entry.status === 'running') {
          result('failed', 'a previous run stopped while publishing: look on the network, then schedule it again');
          continue;
        }
        if (entry.status !== 'pending' || new Date(entry.at) > now) continue;

        // Logged once per reason, so a frequent timer does not flood the log.
        const wait = (reason) => {
          const text = redact(reason);
          if (entry.waiting !== text) {
            entry.waiting = text;
            save(root, data);
            logAction(root, { who: 'scheduler', action: 'publish', network: entry.network, id, result: 'waiting', detail: text });
          }
          result('waiting', text);
        };

        let provider;
        let ready;
        let accessToken;
        try {
          provider = providerFor(entry.network);
          const record = await store.load(entry.network);
          if (!record) { wait(`not connected: shortforge connect ${entry.network}`); continue; }
          if (!record.levels.includes('publish')) { wait('the connection has no "publish" permission'); continue; }
          ready = gate(root, id, entry.network, { policy, env, check, validators });
          if (ready.wait) { wait(ready.wait); continue; }
          const tokens = await provider.refresh(provider, record, env);
          // A rotated refresh token replaces the old one at once.
          if (tokens.refreshToken && tokens.refreshToken !== record.refreshToken) {
            await store.save(entry.network, { ...record, refreshToken: tokens.refreshToken });
          }
          accessToken = tokens.accessToken;
        } catch (error) {
          wait(error.message);
          continue;
        }

        // Saved before sending: if this process dies, it is not sent twice.
        entry.status = 'running';
        delete entry.waiting;
        save(root, data);
        const log = { who: ready.who, action: 'publish', network: entry.network, id, videoSha256: ready.sha };
        // Logged before sending, so a crash leaves a trace of the attempt.
        logAction(root, { ...log, result: 'sending' });
        try {
          // Always private: making it public is the human's step on the network.
          const sent = await provider.publish({ accessToken, video: ready.video, id, visibility: 'private', env });
          const url = cleanUrl(sent.url);
          logAction(root, { ...log, result: 'ok', url });
          Object.assign(entry, { status: 'done', ...(url && { url }) });
          result('done', undefined, url);
        } catch (error) {
          const detail = redact(error.message);
          // Only a refusal says it did not arrive; a timeout or 5xx does not.
          const refused = error.status >= 400 && error.status < 500;
          logAction(root, { ...log, result: refused ? 'failed' : 'unknown', detail });
          Object.assign(entry, { status: 'failed', error: detail });
          result('failed', detail);
        }
        save(root, data);
      }
    }
    return results;
  });
}
