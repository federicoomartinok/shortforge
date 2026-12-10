// Instagram Reels, through YOUR OWN Meta app, Facebook Login and the Page the
// Instagram professional account is linked to.
// Setup, permissions and limits: docs/connectors/instagram.md.
//   publish: POST /{ig-id}/media (media_type=REELS, upload_type=resumable), the
//            bytes to rupload.facebook.com, GET /{container-id}?fields=status_code
//            until FINISHED, then POST /{ig-id}/media_publish
//            https://developers.facebook.com/docs/instagram-platform/content-publishing
//   find:    the reconciliation key is a line of the caption; the account's
//            media are listed (GET /{ig-id}/media)
// Instagram has no private or draft upload: media_publish makes the Reel public
// at once. So it is sent only with a person's approval of a plan that says
// "public", never under "auto" (AGENTS.md, rule 1).
// Tested only against a local mock (test/fixtures/meta/graph-mock.mjs).
import { setTimeout as sleep } from 'node:timers/promises';
import { checkUrl } from './http.mjs';
import { holdsKey, local, metaBase, postCap, withKey } from './meta.mjs';
import { probeMp4 } from './mp4.mjs';

// The content publishing doc gives 100 posts in a rolling 24 hours in one place
// and 50 in another: 50 unless raised (verificar), and the account's own limit
// (GET /{ig-id}/content_publishing_limit) is asked before every post.
export const CAP = { fallback: 50, max: 100 };
// https://developers.facebook.com/docs/instagram-platform/reference/ig-user/media (Reels specs)
export const SPEC = { minSeconds: 3, maxSeconds: 15 * 60, maxBytes: 300 * 1024 * 1024 };
// Same reference: a caption holds at most 2,200 characters, 30 hashtags and 20 @ tags.
const CAPTION = { chars: 2200, hashtags: 30, mentions: 20 };
const ID = /^\d{1,32}$/;

/** Why Instagram would refuse this file as a Reel, or null. */
export function specProblem(video) {
  if (video.length > SPEC.maxBytes) return `an Instagram Reel is at most 300 MB; this video is ${(video.length / 1024 / 1024).toFixed(0)} MB`;
  const info = probeMp4(video);
  if (!info) return 'the video is not an MP4 or MOV file';
  if (info.seconds < SPEC.minSeconds || info.seconds > SPEC.maxSeconds) return `an Instagram Reel lasts 3 seconds to 15 minutes; this video lasts ${info.seconds.toFixed(1)} seconds`;
  if (!info.video) return 'the video has no video track';
  return null;
}

export function instagramAt({
  base, settleMs = 30 * 60_000, callTimeoutMs = 60_000, uploadTimeoutMs = 60 * 60_000,
  pollMs = 60_000, polls = 5, maxPages = 20, now,
} = {}) {
  const meta = metaBase({
    name: 'instagram',
    base,
    callTimeoutMs,
    now,
    cap: (env) => postCap(env, 'SHORTFORGE_INSTAGRAM_POST_CAP', CAP.fallback, CAP.max),
    // Least privilege: find the Page and its linked account, read the account's
    // media (the lookup before a retry), publish.
    // https://developers.facebook.com/docs/instagram-platform/content-publishing
    scopes: { publish: ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'] },
  });

  const provider = Object.assign(meta, {
    settleMs,
    uploadTimeoutMs,
    requires: { qa: true, plan: true },
    // What it posts is public at once: schedule run never sends it under "auto".
    publicAtOnce: true,

    async igId(accessToken, env) {
      const me = await provider.graph('me', { token: accessToken, env, query: { fields: 'instagram_business_account{id,username}' } });
      const account = me.instagram_business_account;
      if (!ID.test(String(account?.id ?? ''))) throw new Error('the Page has no Instagram professional account linked to it');
      return { id: String(account.id), name: String(account.username ?? 'unknown') };
    },

    async account(accessToken, env) {
      return { name: (await provider.igId(accessToken, env)).name };
    },

    /**
     * The fields of the container, from the approved publish plan. Refused
     * (nothing is sent) unless a person approved a plan whose Instagram post
     * says "public", or when the video or caption would be refused.
     */
    metadata(post, { key, video, approved = false } = {}) {
      if (!approved || post?.visibility !== 'public') {
        throw local('Instagram publishes in public at once and has no private upload: it needs your approval of a plan whose instagram post says "visibility": "public" (never under "auto")');
      }
      if (video) {
        const problem = specProblem(video);
        if (problem) throw local(problem);
      }
      const text = String(post.description || post.title || '').trim();
      const caption = withKey(text, key);
      if ([...caption].length > CAPTION.chars) throw local(`an Instagram caption is at most ${CAPTION.chars} characters, counting the reconciliation key`);
      if ((caption.match(/#[^\s#]+/g) ?? []).length > CAPTION.hashtags) throw local(`an Instagram caption holds at most ${CAPTION.hashtags} hashtags`);
      if ((caption.match(/@[\w.]+/g) ?? []).length > CAPTION.mentions) throw local(`an Instagram caption holds at most ${CAPTION.mentions} @ tags`);
      return {
        media_type: 'REELS',
        upload_type: 'resumable',
        caption,
        is_ai_generated: !(approved && post.aiGenerated === false),
      };
    },

    async publish({ accessToken, video, key, visibility, post, approved, env }) {
      if (visibility !== 'public' || approved !== true) throw local('Instagram posts only with your approval of a public post');
      const fields = provider.metadata(post, { key, video, approved });
      const { id: ig } = await provider.igId(accessToken, env);
      const container = await provider.graph(`${ig}/media`, { token: accessToken, env, method: 'POST', form: fields });
      const containerId = String(container.id ?? '');
      if (!ID.test(containerId)) throw new Error('Instagram created no container');
      const upload = checkUrl(provider, container.uri || `https://rupload.facebook.com/ig-api-upload/v27.0/${containerId}`);
      // Nothing is public before media_publish: a refusal up to there is clear.
      const sent = await provider.graph('', {
        url: upload, env, method: 'POST', timeoutMs: uploadTimeoutMs, token: accessToken, body: video,
        headers: { offset: '0', file_size: String(video.length), 'content-type': 'application/octet-stream' },
      });
      if (sent.success !== true) throw local('Instagram did not accept the bytes');
      await provider.waitFor(containerId, accessToken, env);
      const limit = await provider.graph(`${ig}/content_publishing_limit`, { token: accessToken, env, query: { fields: 'config,quota_usage' } });
      const usage = limit.data?.[0];
      const total = Number(usage?.config?.quota_total);
      if (!Number.isInteger(Number(usage?.quota_usage)) || !Number.isInteger(total)) throw local('Instagram did not say how many posts are left today');
      if (Number(usage.quota_usage) >= total) throw local(`Instagram's own limit is reached: ${usage.quota_usage} of ${total} posts in 24 hours`);
      const done = await provider.graph(`${ig}/media_publish`, { token: accessToken, env, method: 'POST', form: { creation_id: containerId } });
      const mediaId = String(done.id ?? '');
      if (!ID.test(mediaId)) throw new Error('Instagram did not say what it published');
      let url;
      try {
        url = (await provider.graph(mediaId, { token: accessToken, env, query: { fields: 'permalink' } })).permalink;
      } catch { /* published either way; the link is a nicety */ }
      return { remoteId: mediaId, url: typeof url === 'string' ? url : undefined };
    },

    /**
     * Asks about the container about once a minute, five times at most, as the
     * doc advises. ERROR, EXPIRED or still not ready: nothing was published.
     */
    async waitFor(containerId, accessToken, env) {
      for (let n = 0; n < polls; n += 1) {
        const { status_code: status } = await provider.graph(containerId, { token: accessToken, env, query: { fields: 'status_code' } });
        if (status === 'FINISHED') return;
        if (status === 'ERROR' || status === 'EXPIRED') throw local(`Instagram's container is ${status}: nothing was published`);
        // Published without media_publish: it may be there, so a lookup settles it.
        if (status === 'PUBLISHED') throw new Error('Instagram says the container is already published');
        if (n < polls - 1) await sleep(pollMs);
      }
      throw local(`Instagram's container was not ready after ${polls} checks: nothing was published`);
    },

    /**
     * Every post of the account whose caption holds the exact key counts. One
     * match is found; none is { found: false }; more than one needs a person.
     */
    async find(key, { accessToken, env }) {
      const { id: ig } = await provider.igId(accessToken, env);
      const matches = [];
      const links = new Map();
      let after;
      for (let n = 0; n < maxPages; n += 1) {
        const list = await provider.graph(`${ig}/media`, { token: accessToken, env, query: { fields: 'id,caption,permalink', limit: '50', after } });
        if (!Array.isArray(list.data)) return {};
        for (const m of list.data) {
          if (!holdsKey(m.caption, key) || !ID.test(String(m.id))) continue;
          matches.push(String(m.id));
          if (typeof m.permalink === 'string') links.set(String(m.id), m.permalink);
        }
        after = list.paging?.next ? list.paging?.cursors?.after : undefined;
        if (after) continue;
        const unique = [...new Set(matches)];
        if (unique.length > 1) return { detail: `${unique.length} Instagram posts carry this upload's key (${unique.join(', ')}): a person must look; delete the extra ones there, and the next run finds the one left` };
        if (unique.length === 1) return { found: true, remoteId: unique[0], url: links.get(unique[0]) };
        return { found: false };
      }
      return { detail: 'the account has more posts than this lookup reads' };
    },
  });
  return provider;
}

export default instagramAt();
