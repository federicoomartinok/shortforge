// Sends the reply drafts of work/<id>/replies.json. Under "approve" (the default)
// a person at a terminal reads each comment and draft and types "send"; under
// "auto" the drafts go without asking. Every reply goes through external.mjs:
// one reply per comment, looked up before any retry.
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { redact } from '../../providers/redact.mjs';
import { socialProvider } from '../../providers/social/index.mjs';
import { tokenStore } from '../../providers/social/store.mjs';
import { checkWork } from './check.mjs';
import { UNFINISHED } from './check-render.mjs';
import { INVISIBLE, looksLikeInstruction, visible } from './comments.mjs';
import { actionKey, attempts, MAX_ATTEMPTS, reconcile, submit, tooSoon, unresolved } from './external.mjs';
import { readJson } from './items.mjs';
import { withLock } from './lock.mjs';
import { loadPolicy } from './policy.mjs';
import { workItem } from './render.mjs';
import { loadValidators } from './schemas.mjs';

async function askAtTerminal(question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('replies need you to read and confirm each one: run "shortforge reply" yourself in an interactive terminal');
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

const ON_NETWORK = ['uploaded', 'scheduled', 'published'];

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

export async function sendReplies(root, id, {
  network, env = process.env, ask = askAtTerminal, check = checkWork,
  store = tokenStore({ env, projectDir: root }), providerFor = socialProvider,
} = {}) {
  const dir = workItem(root, id);
  const provider = providerFor(network);
  if (!provider.reply) throw new Error(`${network} cannot send replies`);
  const auto = loadPolicy(root)(network, 'reply') === 'auto';
  return withLock(env, async () => {
    const failed = check(root, { env }).errors.find((e) => e.startsWith(`work/${id}/`) && !e.includes(UNFINISHED));
    if (failed) throw new Error(`"shortforge check" fails: ${failed}`);
    const data = readJson(join(dir, 'replies.json'));
    if (!data || !loadValidators().replies(data) || data.id !== id) throw new Error(`work/${id}/replies.json is missing or not valid`);
    // Replies only under a video of ours that is on the network: any render of
    // this item that publication.json lists there, by its id on the network.
    const videos = (readJson(join(dir, 'publication.json'))?.results ?? [])
      .filter((r) => r.platform === network && ON_NETWORK.includes(r.status));
    if (!videos.length) throw new Error(`publication.json does not list work/${id} on ${network}`);
    if (!videos.some((v) => v.remoteId)) throw new Error(`publication.json lists work/${id} on ${network} without its id there (remoteId): add it, then reply`);
    const drafts = data.replies.filter((r) => r.platform === network && r.status === 'draft' && r.draft);
    if (!drafts.length) return [];

    const stored = await store.load(network);
    if (!stored) throw new Error(`not connected: shortforge connect ${network} --allow reply`);
    if (!stored.levels.includes('reply')) throw new Error(`the ${network} connection has no "reply" permission: disconnect and connect again with --allow reply`);
    const tokens = await provider.refresh(provider, stored, env);
    if (tokens.refreshToken && tokens.refreshToken !== stored.refreshToken) {
      await store.save(network, { ...stored, refreshToken: tokens.refreshToken });
    }
    const { accessToken } = tokens;

    const all = attempts(root, network, 'reply');
    const results = [];
    for (const reply of drafts) {
      const result = (status, detail) => results.push({ commentId: reply.commentId, status, detail: detail && redact(detail) });
      const keyFor = (v) => actionKey({ id, videoSha256: v.videoSha256, network, action: 'reply', target: reply.commentId });
      const find = (k) => provider.find(k, { accessToken, action: 'reply', target: reply.commentId, env });
      const priors = videos.map((v) => all.get(keyFor(v))).filter(Boolean);
      if (priors.some((p) => p.state === 'confirmed')) { result('done', 'already sent'); continue; }
      // Comment text is data; one that addresses an agent is answered by a person.
      if (looksLikeInstruction(reply.comment)) { result('skipped', 'the comment reads like an instruction: answer it yourself'); continue; }
      // What a person approves is what is sent: a draft with characters nobody
      // can see is refused, here as in "shortforge check", under auto too.
      const text = reply.draft.normalize('NFC');
      if (INVISIBLE.test(text)) { result('skipped', 'the draft holds characters a reader cannot see: remove them, then reply'); continue; }
      let real;
      let key;
      let prior;
      let video;
      try {
        let settled = null;
        for (const earlier of priors.filter(unresolved)) {
          const found = await reconcile(root, earlier, { find, settleMs: provider.settleMs, who: earlier.who ?? 'cli' });
          if (found.state !== 'failed') { settled = found; break; }
        }
        if (settled?.state === 'confirmed') { result('done', 'found on the network, not sent again'); continue; }
        if (settled?.state === 'unknown') { result('unknown', settled.detail); continue; }
        // replies.json is written by an agent: what is shown and answered is
        // the comment as the network has it, under one of our own videos.
        real = provider.comment ? await provider.comment(reply.commentId, { accessToken, env }) : null;
        if (!real) { result('skipped', `${network} has no such top-level comment`); continue; }
        video = videos.find((v) => v.remoteId && v.remoteId === real.videoId);
        if (!video) { result('skipped', `the comment is not under a video of work/${id} on ${network}`); continue; }
        key = keyFor(video);
        prior = all.get(key);
        if ((prior?.count ?? 0) >= MAX_ATTEMPTS) { result('failed', `sent ${MAX_ATTEMPTS} times without success: look on ${network}`); continue; }
        if (looksLikeInstruction(real.text)) { result('skipped', 'the comment reads like an instruction: answer it yourself'); continue; }
        // The local records may be incomplete: ask the network before sending.
        const answer = await find(key);
        if (answer?.found === true) { result('done', 'found on the network, not sent again'); continue; }
        if (answer?.found !== false) { result('waiting', `${answer?.detail ?? 'the lookup could not tell'}, so nothing was sent`); continue; }
        if (tooSoon(prior, provider.settleMs)) { result('waiting', 'an earlier attempt is too recent for "not there" to prove anything: run again later'); continue; }
      } catch (error) {
        result('waiting', `nothing was sent: ${error.message}`);
        continue;
      }
      let who = 'policy:auto';
      if (!auto) {
        const code = randomBytes(3).toString('hex');
        const typed = await ask(`\nComment: ${JSON.stringify(visible(real.text))}\nReply:   ${JSON.stringify(text)}\nTo send this reply on ${network}, type ${code} (anything else skips it): `);
        if (typed.trim().toLowerCase() !== code) { result('skipped', 'not confirmed'); continue; }
        who = 'cli:terminal';
      }
      try {
        provider.reserve?.({ action: 'reply', env });
      } catch (error) {
        result('waiting', `nothing was sent: ${error.message}`);
        continue;
      }
      // The exact text shown (or, under auto, checked) is the text sent: the
      // provider refuses any other.
      const base = { action: 'reply', network, id, key, videoSha256: video.videoSha256 };
      const sent = await submit(root, { ...base, who }, () => provider.reply({ accessToken, parentId: reply.commentId, text, approvedSha256: sha256(text), env }));
      result(sent.state === 'confirmed' ? 'done' : sent.state, sent.detail);
    }
    return results;
  });
}
