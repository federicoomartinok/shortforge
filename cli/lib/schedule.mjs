// Local scheduler. "schedule" only writes a request; every gate is applied when
// it runs, so editing schedule.json grants nothing.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { redact } from '../../providers/redact.mjs';
import { socialProvider } from '../../providers/social/index.mjs';
import { tokenStore } from '../../providers/social/store.mjs';
import { cleanUrl, logAction } from './actions.mjs';
import { checkWork } from './check.mjs';
import { actionKey, attempts, MAX_ATTEMPTS, reconcile, submit, tooSoon, transition, unresolved } from './external.mjs';
import { itemIds, readJson } from './items.mjs';
import { withProjectLock } from './lock.mjs';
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

async function askAtTerminal(question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('--confirm-absent needs you: run it yourself in an interactive terminal');
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

export async function schedule(root, id, { at, network, confirmAbsent = false, env = process.env, ask = askAtTerminal } = {}) {
  const dir = workItem(root, id);
  socialProvider(network);
  const time = ISO.test(at ?? '') ? new Date(at) : null;
  if (!time || Number.isNaN(time.getTime())) throw new Error('--at needs an ISO time with a zone, for example 2027-01-31T18:00:00-03:00');
  const policy = loadPolicy(root)(network, 'publish');
  // The same lock as "schedule run", which writes this file while it sends.
  return withProjectLock(root, env, async () => {
    const data = readSchedule(root, id, loadValidators()) ?? { id, entries: [] };
    if (data.entries.some((e) => e.network === network && e.status === 'done')) {
      throw new Error(`work/${id} is already "done" on ${network}: see work/${id}/actions.log`);
    }
    const previous = data.entries.find((e) => e.network === network);
    // Scheduling again does not forget an upload that may have arrived.
    const held = !confirmAbsent && ['running', 'unknown'].includes(previous?.status);
    if (confirmAbsent) {
      // The way out when a lookup cannot tell, or after too many attempts.
      const video = join(dir, 'out', 'video.mp4');
      const sha = existsSync(video) ? digest(video) : null;
      const open = related(attempts(root, network), id, sha).filter((a) => a.state !== 'confirmed');
      if (sha && !open.some((a) => a.id === id && a.videoSha256 === sha)) {
        open.push({ id, network, videoSha256: sha, key: actionKey({ id, videoSha256: sha, network }) });
      }
      if (!open.length) throw new Error(`nothing to confirm for work/${id} on ${network}`);
      const answer = await ask(`Look for work/${id} on ${network}. If it is NOT there, type "not there": `);
      if (answer.trim().toLowerCase() !== 'not there') throw new Error('not scheduled');
      for (const a of open) {
        transition(root, { who: 'cli', action: 'publish', network, id: a.id, key: a.key, videoSha256: a.videoSha256, state: 'failed', detail: 'a person says it is not there', reset: true });
        record(root, a, { state: 'failed' });
      }
    }
    const entry = { network, at: time.toISOString(), status: held ? 'unknown' : 'pending' };
    data.entries = [...data.entries.filter((e) => e.network !== network), entry];
    save(root, data);
    logAction(root, { who: 'cli', action: 'schedule', network, id, result: 'ok', detail: `at ${entry.at}` });
    return { ...entry, policy };
  });
}

/** Actions about this item, or about the same video under another one. */
const related = (all, id, sha) => [...all.values()].filter((a) => a.id === id || (sha && a.videoSha256 === sha));

const ON_NETWORK = ['uploaded', 'scheduled', 'published'];

const listed = (root, id, network, sha) => (readJson(join(root, 'work', id, 'publication.json'))?.results ?? [])
  .filter((r) => r.platform === network && r.videoSha256 === sha);

// What publication.json may say for each state: only "confirmed" is on the network.
const STATUS = { confirmed: 'uploaded', unknown: 'unknown', failed: 'failed' };

function record(root, { id, network, key, videoSha256 }, { state, remoteId, url }) {
  if (!existsSync(join(root, 'work', id))) return;
  const file = join(root, 'work', id, 'publication.json');
  const results = readJson(file)?.results ?? [];
  const mine = (r) => r.platform === network && r.videoSha256 === videoSha256;
  // What says this video is on the network is only replaced by a confirmation.
  if (state !== 'confirmed' && results.some((r) => mine(r) && ON_NETWORK.includes(r.status))) return;
  // Earlier renders that are on the network stay listed.
  const others = results.filter((r) => r.platform !== network || (!mine(r) && ON_NETWORK.includes(r.status)));
  const result = {
    platform: network, status: STATUS[state], state, key, at: new Date().toISOString(), videoSha256,
    ...(remoteId && { remoteId }), ...(url && { url }),
  };
  writeFileSync(file, `${JSON.stringify({ id, results: [...others, result] }, null, 2)}\n`);
}

/**
 * Why this item may not be published now, or what to publish. The video is read
 * once: the bytes that were verified are the bytes that are sent.
 */
function gate(root, id, network, { policy, env, check, validators, provider = {}, now = new Date() }) {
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
  let approval;
  const auto = policy(network, 'publish') === 'auto';
  // A network with no private upload goes public at once: only with your approval.
  if (auto && provider.publicAtOnce) return { wait: `${network} publishes in public at once, so it is never sent under "auto": set it to approve in channel/policy.yaml` };
  // "auto" skips your approval, never the blind review of this exact video; a
  // real network asks for that review under "approve" too.
  if (auto || provider.requires?.qa) {
    const qa = readJson(join(dir, 'qa-report.json'));
    const mode = auto ? '"auto"' : network;
    if (!qa || !validators['qa-report'](qa) || qa.id !== id) return { wait: `${mode} needs a valid qa-report.json (blind QA)` };
    if (qa.videoSha256 !== sha) return { wait: 'the blind QA report is not about this video (stale): run "shortforge qa-prep" and blind QA again' };
    if (qa.verdict !== 'pass' || qa.checks.some((c) => c.blocking && c.answer === 'no')) return { wait: 'blind QA rejected this video' };
  }
  if (!auto) {
    approval = readJson(join(dir, 'approval.json'));
    if (!approval) return { wait: `needs your approval: shortforge approve ${id} --platforms ${network} --by <your name>` };
    if (!validators.approval(approval) || approval.id !== id) return { wait: 'approval.json is not valid' };
    const forged = sealProblem(approval, env);
    if (forged) return { wait: `approval.json ${forged}` };
    if (approval.videoSha256 !== sha) return { wait: 'the video changed after approval' };
    if (!approval.platforms.includes(network)) return { wait: `the approval does not include ${network}` };
    who = approval.approvedBy;
  }
  const all = attempts(root, network);
  if (related(all, id, sha).some((a) => a.videoSha256 === sha && a.state === 'confirmed')) {
    return { wait: `this video was already published on ${network}` };
  }
  if (listed(root, id, network, sha).some((r) => ON_NETWORK.includes(r.status))) {
    return { wait: `publication.json already lists this video on ${network}` };
  }
  const key = actionKey({ id, videoSha256: sha, network });
  let publish = {};
  if (provider.requires?.plan) {
    // The texts sent with the video are the ones you approved with it.
    const file = join(dir, 'publish-plan.json');
    if (!existsSync(file)) return { wait: `${network} needs work/${id}/publish-plan.json with a ${network} post` };
    const bytes = readFileSync(file);
    let plan;
    try {
      plan = JSON.parse(bytes.toString('utf8'));
    } catch {
      return { wait: 'publish-plan.json is not valid JSON' };
    }
    if (!validators['publish-plan'](plan) || plan.id !== id) return { wait: 'publish-plan.json is not valid: see "shortforge check"' };
    const post = plan.posts.find((p) => p.platform === network);
    if (!post) return { wait: `publish-plan.json has no ${network} post` };
    if (approval && approval.publishPlanSha256 !== createHash('sha256').update(bytes).digest('hex')) {
      return { wait: `publish-plan.json changed after approval, or the approval does not cover it: shortforge approve ${id} --platforms ${network} --by <your name>` };
    }
    // A scheduled public release only with your approval of the plan that says so.
    const at = post.scheduledAt && Date.parse(post.scheduledAt);
    const publishAt = approval && post.visibility === 'public' && at > now.getTime() ? new Date(at).toISOString() : undefined;
    // approved: a person approved this plan, so its opt-outs count (never under auto).
    const approved = Boolean(approval);
    try {
      provider.metadata(post, { key, publishAt, video, approved });
    } catch (error) {
      return { wait: error.message };
    }
    publish = { post, approved, ...(publishAt && { publishAt }) };
  }
  // Counted by video, so copying or renaming the item does not restart it.
  const sent = [...all.values()].filter((a) => a.videoSha256 === sha).reduce((sum, a) => sum + a.count, 0);
  if (sent >= MAX_ATTEMPTS) {
    return { stop: `sent ${MAX_ATTEMPTS} times without success: look on ${network}, then use "schedule --confirm-absent"` };
  }
  const cleared = Boolean(all.get(key)?.cleared);
  const unanswered = !all.has(key) && listed(root, id, network, sha).some((r) => r.status === 'unknown');
  return { video, sha, key, who, cleared, unanswered, publish };
}

export async function runDue(root, {
  env = process.env, now = new Date(), check = checkWork,
  store = tokenStore({ env, projectDir: root }), providerFor = socialProvider,
} = {}) {
  return withProjectLock(root, env, async () => {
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
        const { network } = entry;
        const result = (status, detail, url) => results.push({ id, network, status, detail, url });
        if (!['pending', 'running', 'unknown'].includes(entry.status)) continue;
        if (entry.status === 'pending' && new Date(entry.at) > now) continue;

        const settle = (status, fields = {}) => {
          delete entry.waiting;
          delete entry.error;
          Object.assign(entry, { status }, fields);
          save(root, data);
        };
        // Logged once per reason, so a frequent timer does not flood the log.
        const wait = (reason, status = 'pending') => {
          const text = redact(reason);
          if (entry.waiting !== text || entry.status !== status) {
            settle(status, { waiting: text });
            logAction(root, { who: 'scheduler', action: 'publish', network, id, result: 'waiting', detail: text });
          }
          result(status === 'unknown' ? 'unknown' : 'waiting', text);
        };

        const video = join(root, 'work', id, 'out', 'video.mp4');
        const current = existsSync(video) ? digest(video) : null;
        const all = attempts(root, network);
        const open = related(all, id, current).filter(unresolved);
        // The entry says something was sent, and no record says what: a lost log.
        const orphan = ['running', 'unknown'].includes(entry.status) && !open.length
          && !(current && all.has(actionKey({ id, videoSha256: current, network })));
        // Kept as "unknown" until a lookup settles it.
        const held = open.length || orphan ? 'unknown' : 'pending';

        let provider;
        let accessToken;
        const signIn = async () => {
          if (accessToken) return true;
          provider = providerFor(network);
          const stored = await store.load(network);
          if (!stored) { wait(`not connected: shortforge connect ${network}`, held); return false; }
          if (!stored.levels.includes('publish')) { wait('the connection has no "publish" permission', held); return false; }
          const tokens = await provider.refresh(provider, stored, env);
          // A rotated refresh token replaces the old one at once.
          if (tokens.refreshToken && tokens.refreshToken !== stored.refreshToken) {
            await store.save(network, { ...stored, refreshToken: tokens.refreshToken });
          }
          accessToken = tokens.accessToken;
          return true;
        };

        let ready;
        try {
          // First settle what may already be on the network.
          let stopped = false;
          for (const attempt of open) {
            if (!await signIn()) { stopped = true; break; }
            const found = await reconcile(root, attempt, {
              find: provider.find && ((key) => provider.find(key, { accessToken, action: attempt.action, env })),
              settleMs: provider.settleMs,
            });
            record(root, attempt, found);
            if (found.state === 'failed') continue;
            stopped = true;
            if (found.state === 'unknown') {
              wait(`it may be on ${network} (${found.detail}); nothing is sent until a lookup settles it`, 'unknown');
            } else if (attempt.id === id && attempt.videoSha256 === current) {
              settle('done', found.url ? { url: found.url } : {});
              result('done', 'found on the network, not sent again', found.url);
            } else {
              const error = `an earlier attempt is on ${network} (work/${attempt.id}): look there before scheduling again`;
              settle('failed', { error });
              result('failed', error);
            }
            break;
          }
          if (stopped) continue;

          // Gates first: nothing is signed in for an item that may not be sent.
          ready = gate(root, id, network, { policy, env, check, validators, provider: providerFor(network), now });
          if (ready.stop) {
            settle('failed', { error: ready.stop });
            result('failed', ready.stop);
            continue;
          }
          if (ready.wait) { wait(ready.wait, orphan ? 'unknown' : 'pending'); continue; }
          if (!await signIn()) continue;

          // The local records may be lost or incomplete: ask the network too.
          let answer = {};
          let failure = 'the lookup could not tell';
          if (!provider.find) failure = `${network} cannot be searched`;
          else {
            try {
              answer = await provider.find(ready.key, { accessToken, action: 'publish', env });
            } catch (error) {
              failure = `the lookup failed: ${error.message}`;
            }
          }
          const action = { who: ready.who, action: 'publish', network, id, key: ready.key, videoSha256: ready.sha };
          if (answer?.found === true && answer.remoteId) {
            const url = cleanUrl(answer.url);
            transition(root, { ...action, state: 'confirmed', url, detail: 'found by lookup' });
            record(root, action, { state: 'confirmed', remoteId: redact(answer.remoteId), url });
            settle('done', url ? { url } : {});
            result('done', 'found on the network, not sent again', url);
            continue;
          }
          // A person who looked outweighs a lookup that cannot tell.
          if (!ready.cleared) {
            if (orphan || ready.unanswered) {
              wait(`an upload to ${network} may have arrived and no record explains it: look there, then use "schedule --confirm-absent"`, 'unknown');
              continue;
            }
            if (answer?.found !== false) {
              wait(`not sent, because ${answer?.detail ?? failure}: look on ${network}, then use "schedule --confirm-absent"`);
              continue;
            }
            // A network lists an upload late: "not there" right after an attempt
            // proves nothing, unless the network said it failed.
            if (!answer.refused && tooSoon(attempts(root, network).get(ready.key), provider.settleMs)) {
              wait(`an earlier upload to ${network} is too recent for "not there" to prove anything: run again later`);
              continue;
            }
          }
        } catch (error) {
          wait(error.message, held);
          continue;
        }

        // Quota and other local limits: refused here, nothing counts as an attempt.
        try {
          provider.reserve?.({ action: 'publish', env });
        } catch (error) {
          wait(`not sent: ${error.message}`);
          continue;
        }
        // Saved before sending: if this process dies, it is looked up, not resent.
        settle('running');
        const action = { who: ready.who, action: 'publish', network, id, key: ready.key, videoSha256: ready.sha };
        const sent = await submit(root, action, (key) => (
          // Always private: making it public is the human's step on the network.
          // The one exception, Instagram, has no private upload: it got here only
          // with your approval of a plan that says public (see gate()).
          provider.publish({ accessToken, video: ready.video, id, key, visibility: provider.publicAtOnce ? 'public' : 'private', env, ...ready.publish })
        ));
        record(root, action, sent);
        if (sent.state === 'confirmed') {
          settle('done', sent.url ? { url: sent.url } : {});
          result('done', undefined, sent.url);
        } else {
          const status = sent.state === 'unknown' ? 'unknown' : 'failed';
          settle(status, { error: sent.detail });
          result(status, sent.detail);
        }
      }
    }
    return results;
  });
}
