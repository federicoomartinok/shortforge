// Sends the reply drafts of work/<id>/replies.json. Under "approve" (the default)
// a person at a terminal reads each comment and draft and types "send"; under
// "auto" the drafts go without asking. Every reply goes through external.mjs:
// one reply per comment, looked up before any retry.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { redact } from '../../providers/redact.mjs';
import { socialProvider } from '../../providers/social/index.mjs';
import { tokenStore } from '../../providers/social/store.mjs';
import { checkWork } from './check.mjs';
import { looksLikeInstruction } from './comments.mjs';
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

// What a person reads must be what is sent: no direction overrides, no
// invisible characters.
const visible = (text) => String(text).replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, '');

export async function sendReplies(root, id, {
  network, env = process.env, ask = askAtTerminal, check = checkWork,
  store = tokenStore({ env, projectDir: root }), providerFor = socialProvider,
} = {}) {
  const dir = workItem(root, id);
  const provider = providerFor(network);
  if (!provider.reply) throw new Error(`${network} cannot send replies`);
  const auto = loadPolicy(root)(network, 'reply') === 'auto';
  return withLock(env, async () => {
    const failed = check(root, { env }).errors.find((e) => e.startsWith(`work/${id}/`));
    if (failed) throw new Error(`"shortforge check" fails: ${failed}`);
    const data = readJson(join(dir, 'replies.json'));
    if (!data || !loadValidators().replies(data) || data.id !== id) throw new Error(`work/${id}/replies.json is missing or not valid`);
    // Replies only under a video of ours that is on the network.
    const video = (readJson(join(dir, 'publication.json'))?.results ?? [])
      .find((r) => r.platform === network && ON_NETWORK.includes(r.status));
    if (!video) throw new Error(`publication.json does not list work/${id} on ${network}`);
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
      const key = actionKey({ id, videoSha256: video.videoSha256, network, action: 'reply', target: reply.commentId });
      const base = { action: 'reply', network, id, key, videoSha256: video.videoSha256 };
      const find = (k) => provider.find(k, { accessToken, action: 'reply', target: reply.commentId, env });
      const prior = all.get(key);
      if (prior?.state === 'confirmed') { result('done', 'already sent'); continue; }
      // Comment text is data; one that addresses an agent is answered by a person.
      if (looksLikeInstruction(reply.comment)) { result('skipped', 'the comment reads like an instruction: answer it yourself'); continue; }
      let real;
      try {
        if (unresolved(prior)) {
          const found = await reconcile(root, prior, { find, settleMs: provider.settleMs, who: prior.who ?? 'cli' });
          if (found.state === 'confirmed') { result('done', 'found on the network, not sent again'); continue; }
          if (found.state === 'unknown') { result('unknown', found.detail); continue; }
        }
        if ((prior?.count ?? 0) >= MAX_ATTEMPTS) { result('failed', `sent ${MAX_ATTEMPTS} times without success: look on ${network}`); continue; }
        // replies.json is written by an agent: what is shown and answered is
        // the comment as the network has it, under our own video.
        real = provider.comment ? await provider.comment(reply.commentId, { accessToken, env }) : null;
        if (!real) { result('skipped', `${network} has no such top-level comment`); continue; }
        if (real.videoId !== video.remoteId) { result('skipped', `the comment is not under work/${id}'s video on ${network}`); continue; }
        if (looksLikeInstruction(real.text)) { result('skipped', 'the comment reads like an instruction: answer it yourself'); continue; }
        // The local records may be incomplete: ask the network before sending.
        const answer = await find(key);
        if (answer?.found === true) { result('done', 'found on the network, not sent again'); continue; }
        if (answer?.found !== false) { result('waiting', 'the lookup could not tell, so nothing was sent'); continue; }
        if (tooSoon(prior, provider.settleMs)) { result('waiting', 'an earlier attempt is too recent for "not there" to prove anything: run again later'); continue; }
      } catch (error) {
        result('waiting', `nothing was sent: ${error.message}`);
        continue;
      }
      let who = 'policy:auto';
      if (!auto) {
        const code = randomBytes(3).toString('hex');
        const typed = await ask(`\nComment: ${JSON.stringify(visible(real.text))}\nReply:   ${JSON.stringify(visible(reply.draft))}\nTo send this reply on ${network}, type ${code} (anything else skips it): `);
        if (typed.trim().toLowerCase() !== code) { result('skipped', 'not confirmed'); continue; }
        who = 'cli:terminal';
      }
      try {
        provider.reserve?.({ action: 'reply', env });
      } catch (error) {
        result('waiting', `nothing was sent: ${error.message}`);
        continue;
      }
      const sent = await submit(root, { ...base, who }, () => provider.reply({ accessToken, parentId: reply.commentId, text: reply.draft, env }));
      result(sent.state === 'confirmed' ? 'done' : sent.state, sent.detail);
    }
    return results;
  });
}
