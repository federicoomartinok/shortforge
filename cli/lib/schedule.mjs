// Local scheduler. "schedule" only writes a request; every gate is applied when
// it runs, so editing schedule.json grants nothing.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { redact } from '../../providers/redact.mjs';
import { socialProvider } from '../../providers/social/index.mjs';
import { tokenStore } from '../../providers/social/store.mjs';
import { cleanUrl, logAction, readActions } from './actions.mjs';
import { checkWork } from './check.mjs';
import { itemIds, readJson } from './items.mjs';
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

export function schedule(root, id, { at, network } = {}) {
  workItem(root, id);
  socialProvider(network);
  const time = ISO.test(at ?? '') ? new Date(at) : null;
  if (!time || Number.isNaN(time.getTime())) throw new Error('--at needs an ISO time with a zone, for example 2027-01-31T18:00:00-03:00');
  const data = readSchedule(root, id, loadValidators()) ?? { id, entries: [] };
  const previous = data.entries.find((e) => e.network === network);
  if (previous && ['done', 'running'].includes(previous.status)) {
    throw new Error(`work/${id} is already "${previous.status}" on ${network}: check the network and work/${id}/actions.log`);
  }
  const entry = { network, at: time.toISOString(), status: 'pending' };
  data.entries = [...data.entries.filter((e) => e.network !== network), entry];
  const policy = loadPolicy(root)(network, 'publish');
  save(root, data);
  logAction(root, { who: 'cli', action: 'schedule', network, id, result: 'ok', detail: `at ${entry.at}` });
  return { ...entry, policy };
}

/**
 * Why this item may not be published now, or what to publish. The video is read
 * once: the bytes that were verified are the bytes that are sent.
 */
function gate(root, id, network, { policy, env, check, validators }) {
  const dir = join(root, 'work', id);
  const blocked = readJson(join(dir, 'state.json'))?.blocked;
  if (blocked) return { wait: `the item is blocked: ${blocked}` };
  const file = join(dir, 'out', 'video.mp4');
  if (!existsSync(file)) return { wait: 'there is no rendered video' };
  const video = readFileSync(file);
  const sha = createHash('sha256').update(video).digest('hex');

  const { errors, notes } = check(root, { env });
  const failed = errors.find((e) => e.startsWith(`work/${id}/`));
  if (failed) return { wait: `"shortforge check" fails: ${failed}` };
  if (notes.some((n) => n.startsWith(`work/${id}: silent draft`))) return { wait: 'a silent draft is never published' };

  let who = 'policy:auto';
  if (policy(network, 'publish') !== 'auto') {
    const approval = readJson(join(dir, 'approval.json'));
    if (!approval) return { wait: `needs your approval: shortforge approve ${id} --platforms ${network} --by <your name>` };
    if (!validators.approval(approval) || approval.id !== id) return { wait: 'approval.json is not valid' };
    const forged = sealProblem(approval, env);
    if (forged) return { wait: `approval.json ${forged}` };
    if (approval.videoSha256 !== sha) return { wait: 'the video changed after approval' };
    if (!approval.platforms.includes(network)) return { wait: `the approval does not include ${network}` };
    who = approval.approvedBy;
  }
  const again = readActions(root).some((a) => a.action === 'publish' && a.result === 'ok' && a.id === id && a.network === network && a.videoSha256 === sha);
  if (again) return { wait: `this video was already published on ${network}` };
  return { video, sha, who };
}

export async function runDue(root, {
  env = process.env, now = new Date(), check = checkWork,
  store = tokenStore({ env, projectDir: root }), providerFor = socialProvider,
} = {}) {
  mkdirSync(join(root, 'memory'), { recursive: true });
  const lock = join(root, 'memory', 'schedule.lock');
  try {
    closeSync(openSync(lock, 'wx'));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('another "schedule run" is going (if none is, delete memory/schedule.lock)');
  }
  try {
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
          result('failed', 'a previous run stopped while publishing: check the network before doing anything else');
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
        try {
          // Always private: making it public is the human's step on the network.
          const sent = await provider.publish({ accessToken, video: ready.video, id, visibility: 'private', env });
          const url = cleanUrl(sent.url);
          logAction(root, { ...log, result: 'ok', url });
          Object.assign(entry, { status: 'done', ...(url && { url }) });
          result('done', undefined, url);
        } catch (error) {
          const detail = redact(error.message);
          logAction(root, { ...log, result: 'failed', detail });
          Object.assign(entry, { status: 'failed', error: detail });
          result('failed', detail);
        }
        save(root, data);
      }
    }
    return results;
  } finally {
    rmSync(lock, { force: true });
  }
}
