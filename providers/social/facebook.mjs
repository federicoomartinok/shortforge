// Facebook Page Reels, with YOUR OWN Meta app and Facebook Login.
// Setup, permissions and limits: docs/connectors/facebook.md.
//   upload:  POST /{page-id}/video_reels upload_phase=start, the bytes to
//            rupload.facebook.com, GET /{video-id}?fields=status, then
//            upload_phase=finish with video_state=DRAFT: never published
//            https://developers.facebook.com/docs/video-api/guides/reels-publishing
//   find:    the reconciliation key is a line of the description; the Page's
//            reels are listed (GET /{page-id}/video_reels)
// Tested only against a local mock (test/fixtures/meta/graph-mock.mjs).
import { checkUrl } from './http.mjs';
import { holdsKey, local, metaBase, postCap, withKey } from './meta.mjs';
import { probeMp4 } from './mp4.mjs';

// Meta allows 30 Reels posted through the API per Page in a rolling 24 hours,
// and asks the app to enforce it. ShortForge stays below: 25 unless raised.
export const CAP = { fallback: 25, max: 30 };
// https://developers.facebook.com/docs/video-api/guides/reels-publishing (specs)
export const SPEC = { minSeconds: 3, maxSeconds: 90, video: ['avc1', 'avc3', 'hvc1', 'hev1'], audio: ['mp4a'] };
const ID = /^\d{1,32}$/;

/** Why Facebook would refuse this file as a Reel, or null. */
export function specProblem(video) {
  const info = probeMp4(video);
  if (!info) return 'the video is not an MP4 file';
  if (info.seconds < SPEC.minSeconds || info.seconds > SPEC.maxSeconds) return `a Facebook Reel lasts ${SPEC.minSeconds} to ${SPEC.maxSeconds} seconds; this video lasts ${info.seconds.toFixed(1)}`;
  if (!SPEC.video.includes(info.video)) return `a Facebook Reel needs H.264 or H.265 video, not ${info.video ?? 'none'}`;
  if (info.audio && !SPEC.audio.includes(info.audio)) return `a Facebook Reel needs AAC audio, not ${info.audio}`;
  if (!info.width || !info.height || Math.abs(info.width / info.height - 9 / 16) > 0.01) return `a Facebook Reel is 9:16; this video is ${info.width}x${info.height}`;
  return null;
}

export function facebookAt({
  base, settleMs = 30 * 60_000, callTimeoutMs = 60_000, uploadTimeoutMs = 60 * 60_000, maxPages = 20, now,
} = {}) {
  const meta = metaBase({
    name: 'facebook',
    base,
    callTimeoutMs,
    now,
    cap: (env) => postCap(env, 'SHORTFORGE_FACEBOOK_POST_CAP', CAP.fallback, CAP.max),
    // Least privilege: list the Pages, read them (the lookup before a retry),
    // post on them. https://developers.facebook.com/docs/permissions
    scopes: { publish: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'] },
  });

  const provider = Object.assign(meta, {
    settleMs,
    uploadTimeoutMs,
    // What schedule run must verify before an upload, whatever the policy.
    requires: { qa: true, plan: true },

    /**
     * The fields of the finish call, from the approved publish plan. Always a
     * draft. The AI label is on unless the plan a person approved turns it off.
     * Throws (and nothing is sent) when the video or the texts would be refused.
     */
    metadata(post, { key, video, approved = false } = {}) {
      if (video) {
        const problem = specProblem(video);
        if (problem) throw local(problem);
      }
      const text = String(post?.description || post?.title || '').trim();
      if (!text) throw local('the publish plan has no Facebook description or title');
      return {
        description: withKey(text, key),
        video_state: 'DRAFT',
        is_ai_generated: !(approved && post.aiGenerated === false),
      };
    },

    async publish({ accessToken, video, key, visibility, post, approved, env }) {
      // A draft is the private state of a Page Reel: a person publishes it.
      if (visibility !== 'private') throw local('Facebook Reels are only sent as drafts');
      const fields = provider.metadata(post, { key, video, approved });
      const { id: page } = await provider.pageId(accessToken, env);
      const start = await provider.graph(`${page}/video_reels`, { token: accessToken, env, method: 'POST', form: { upload_phase: 'start' } });
      const videoId = String(start.video_id ?? '');
      if (!ID.test(videoId)) throw new Error('Facebook opened no upload');
      const upload = checkUrl(provider, start.upload_url || `https://rupload.facebook.com/video-upload/v27.0/${videoId}`);
      // Nothing is visible before the finish call: a refusal up to there is clear.
      const sent = await provider.sendBytes(upload, video, accessToken, env);
      if (!sent) throw local('Facebook did not accept the bytes');
      const status = await provider.graph(videoId, { token: accessToken, env, query: { fields: 'status' } });
      if (status.status?.uploading_phase?.status === 'error') throw local('Facebook could not read the uploaded bytes');
      const done = await provider.graph(`${page}/video_reels`, {
        token: accessToken, env, method: 'POST', form: { upload_phase: 'finish', video_id: videoId, ...fields },
      });
      if (done.success !== true) throw new Error('Facebook did not confirm the draft');
      return { remoteId: videoId, url: `https://www.facebook.com/reel/${videoId}` };
    },

    /** The whole file in one request, with the Page token as Meta's rupload asks. */
    async sendBytes(url, video, accessToken, env) {
      const data = await provider.graph('', {
        url, env, method: 'POST', timeoutMs: uploadTimeoutMs, token: accessToken, body: video,
        headers: { offset: '0', file_size: String(video.length), 'content-type': 'application/octet-stream' },
      });
      return data.success === true;
    },

    /**
     * Every reel of the Page whose description holds the exact key counts. One
     * match is found; none is { found: false }; more than one needs a person.
     * A match Facebook could not process holds nothing: { found: false, refused: true }.
     */
    async find(key, { accessToken, env }) {
      const { id: page } = await provider.pageId(accessToken, env);
      const live = [];
      const dead = [];
      let after;
      for (let n = 0; n < maxPages; n += 1) {
        const list = await provider.graph(`${page}/video_reels`, {
          token: accessToken, env, query: { fields: 'id,description,status', limit: '50', after },
        });
        if (!Array.isArray(list.data)) return {};
        for (const v of list.data) {
          if (!holdsKey(v.description, key) || !ID.test(String(v.id))) continue;
          (v.status?.video_status === 'error' ? dead : live).push(String(v.id));
        }
        after = list.paging?.next ? list.paging?.cursors?.after : undefined;
        if (after) continue;
        const matches = [...new Set(live)];
        if (matches.length > 1) return { detail: `${matches.length} reels on the Facebook Page carry this upload's key (${matches.join(', ')}): a person must look; delete the extra ones there, and the next run finds the one left` };
        if (matches.length === 1) return { found: true, remoteId: matches[0], url: `https://www.facebook.com/reel/${matches[0]}` };
        if (dead.length) return { found: false, refused: true, detail: `Facebook could not process the upload (${[...new Set(dead)].join(', ')})` };
        return { found: false };
      }
      return { detail: 'the Page has more reels than this lookup reads' };
    },
  });
  return provider;
}

export default facebookAt();
