// YouTube, with YOUR OWN Google Cloud project and "Desktop app" OAuth client.
// Setup, scopes, quota and limits: docs/connectors/youtube.md.
//   upload:  resumable upload of the YouTube Data API v3, always private
//            https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
//   find:    the reconciliation key is a video tag; the channel's uploads are
//            listed (channels.list, playlistItems.list, videos.list)
//   reply:   comments.insert, one reply per comment
// Tested only against a local mock (test/fixtures/youtube/google-mock.mjs).
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { call, checkUrl, exchange, failure } from './http.mjs';
import { refresh as oauthRefresh } from './oauth.mjs';
import { capFrom, QuotaError, quotaMeter } from './quota.mjs';

const SCOPE = 'https://www.googleapis.com/auth/';
const GOOGLE = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  api: 'https://www.googleapis.com/youtube/v3',
  upload: 'https://www.googleapis.com/upload/youtube/v3/videos',
};
const PATHS = Object.fromEntries(Object.entries(GOOGLE).map(([name, url]) => [name, new URL(url).pathname]));

// https://developers.google.com/youtube/v3/determine_quota_cost
// An upload is counted in its own bucket ("uploads"); the rest in "units".
export const COST = {
  insert: { uploads: 1 },
  list: { units: 1 }, // channels, playlistItems, videos, comments
  reply: { units: 50 }, // comments.insert
};

const ID = /^[\w-]{1,64}$/;
// A reply's id is the parent's id, a dot and its own.
const COMMENT_ID = /^[\w.-]{1,128}$/;
const FORBIDDEN = /[<>]/;
// Tags: 500 characters in total; a tag with a space counts its quotes, and the
// separators count too (https://developers.google.com/youtube/v3/docs/videos).
const tagLength = (tags) => tags.reduce((sum, tag) => sum + tag.length + (/\s/.test(tag) ? 2 : 0), 0) + Math.max(tags.length - 1, 0);

const local = (message) => Object.assign(new Error(message), { notSent: true });

/**
 * The YouTube provider. base points every endpoint at a mock on 127.0.0.1 (for
 * tests); without it, only Google's own HTTPS hosts are contacted.
 */
export function youtubeAt({
  base, settleMs = 30 * 60_000, uploadTimeoutMs = 60 * 60_000, callTimeoutMs = 60_000,
  retries = 5, retryDelayMs = 1_000, maxPages = 20, now,
} = {}) {
  const endpoints = base
    ? () => Object.fromEntries(Object.entries(PATHS).map(([name, path]) => [name, `${base.replace(/\/+$/, '')}${path}`]))
    : () => GOOGLE;
  const meter = (env) => quotaMeter({
    env,
    now,
    network: 'youtube',
    timeZone: 'America/Los_Angeles', // daily quota resets at midnight Pacific time
    buckets: {
      units: {
        cap: capFrom(env, 'SHORTFORGE_YOUTUBE_QUOTA_CAP', 10_000),
        label: 'units',
        hint: 'It resets at midnight Pacific time. If your Google Cloud project has more quota, raise SHORTFORGE_YOUTUBE_QUOTA_CAP.',
      },
      uploads: {
        cap: capFrom(env, 'SHORTFORGE_YOUTUBE_UPLOAD_CAP', 100),
        label: 'upload(s)',
        hint: 'It resets at midnight Pacific time. If your Google Cloud project has more, raise SHORTFORGE_YOUTUBE_UPLOAD_CAP.',
      },
    },
  });

  const provider = {
    name: 'youtube',
    loopbackOnly: Boolean(base),
    hosts: base ? [] : ['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com'],
    // Google gives every "Desktop app" client a secret, and does not treat it as
    // confidential. ShortForge keeps it in the keychain anyway.
    clientSecret: 'required',
    // Least privilege per permission. channels.list and playlistItems.list do not
    // accept youtube.upload, so "publish" also asks to read: without it the
    // uploads could not be looked up before a retry.
    scopes: {
      read: [`${SCOPE}youtube.readonly`],
      publish: [`${SCOPE}youtube.upload`, `${SCOPE}youtube.readonly`],
      reply: [`${SCOPE}youtube.force-ssl`],
    },
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    endpoints,
    settleMs,
    uploadTimeoutMs,
    // What schedule run must verify before an upload, whatever the policy.
    requires: { qa: true, plan: true },

    async refresh(self, record, env) {
      try {
        return await oauthRefresh(self, record, env);
      } catch (error) {
        if (error.reason !== 'invalid_grant') throw error;
        throw new Error('Google refused the stored YouTube connection (invalid_grant): it was revoked, it expired (after 7 days while the consent screen is in "Testing"), or it was replaced. Run "shortforge disconnect youtube --force", then connect again');
      }
    },

    // https://developers.google.com/identity/protocols/oauth2/native-app: only the token.
    async revoke(self, record, env) {
      await call(self, endpoints(env).revoke, { method: 'POST', form: { token: record.refreshToken } });
    },

    async api(path, query, { accessToken, env, method = 'GET', body, cost = COST.list, what }) {
      meter(env).spend(cost, what);
      const url = new URL(`${endpoints(env).api}/${path}`);
      for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, value);
      return call(provider, url, {
        method, token: accessToken, timeoutMs: callTimeoutMs,
        ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json; charset=UTF-8' } }),
      });
    },

    async account(accessToken, env) {
      const data = await provider.api('channels', { part: 'snippet', mine: 'true' }, { accessToken, env, what: 'reading the channel name' });
      return { name: String(data.items?.[0]?.snippet?.title ?? 'unknown') };
    },

    /**
     * The video resource sent with the upload, from the approved publish plan.
     * Always private; publishAt only when the caller passes it. Throws (and
     * nothing is sent) when YouTube would refuse the texts.
     */
    metadata(post, { key, publishAt } = {}) {
      const title = String(post?.title ?? '').trim();
      const description = post?.description ?? '';
      if (!title) throw local('the publish plan has no YouTube title');
      if (title.length > 100 || FORBIDDEN.test(title)) throw local('the YouTube title must be at most 100 characters, without < or >');
      // Counted in UTF-8 bytes, the stricter reading of the 5,000 limit.
      if (Buffer.byteLength(description) > 5000 || FORBIDDEN.test(description)) throw local('the YouTube description must be at most 5000 bytes, without < or >');
      const tags = [...new Set([...(post.tags ?? []).map((t) => t.trim()).filter(Boolean), ...(key ? [key] : [])])];
      if (tags.some((t) => FORBIDDEN.test(t))) throw local('YouTube tags cannot contain < or >');
      if (tagLength(tags) > 500) throw local(`the YouTube tags take ${tagLength(tags)} of 500 characters, counting the reconciliation tag: shorten them`);
      return {
        snippet: { title, description, tags },
        status: { privacyStatus: 'private', ...(publishAt && { publishAt }) },
      };
    },

    /** Today's local count and caps, without spending. Throws on an unreadable count. */
    quotaStatus(env) {
      const m = meter(env);
      return {
        day: m.day(),
        used: m.used(),
        caps: { units: capFrom(env, 'SHORTFORGE_YOUTUBE_QUOTA_CAP', 10_000), uploads: capFrom(env, 'SHORTFORGE_YOUTUBE_UPLOAD_CAP', 100) },
      };
    },

    /**
     * Spends the quota of one upload or reply before the action is logged, so a
     * cap (or a bad cap setting) stops it without counting as an attempt.
     */
    reserve({ action = 'publish', env }) {
      if (action === 'reply') meter(env).spend(COST.reply, 'a reply');
      else meter(env).spend(COST.insert, 'an upload');
    },

    async publish({ accessToken, video, key, visibility, post, publishAt, env }) {
      // Without privacyStatus YouTube makes an upload public: it is always set.
      if (visibility !== 'private') throw local('YouTube uploads are only sent as private');
      // The gate may have run a while ago: a release time that is no longer in
      // the future would publish at once, so the video then stays private.
      const release = publishAt && Date.parse(publishAt) > (now ? now() : new Date()).getTime() + 60_000 ? publishAt : undefined;
      const resource = provider.metadata(post, { key, publishAt: release });
      const url = new URL(endpoints(env).upload);
      url.searchParams.set('uploadType', 'resumable');
      url.searchParams.set('part', 'snippet,status');
      const start = await exchange(provider, url, {
        method: 'POST',
        token: accessToken,
        timeoutMs: callTimeoutMs,
        body: JSON.stringify(resource),
        headers: {
          'content-type': 'application/json; charset=UTF-8',
          'x-upload-content-length': String(video.length),
          'x-upload-content-type': 'video/mp4',
        },
      });
      if (start.status !== 200) throw failure(start);
      const session = start.headers.get('location');
      if (!session) throw new Error('YouTube opened no upload session');
      return provider.sendBytes(checkUrl(provider, session), video, accessToken);
    },

    /**
     * Sends the bytes, asking the session how much arrived after each break.
     * Once bytes may have left, no answer short of the created video is a
     * refusal: the error carries no status, so the attempt is "unknown" and a
     * lookup settles it before anything is sent again.
     */
    async sendBytes(session, video, accessToken) {
      const total = video.length;
      const finished = ({ status, data }) => [200, 201].includes(status) && ID.test(String(data?.id ?? ''));
      const result = ({ data }) => ({ remoteId: data.id, url: `https://www.youtube.com/watch?v=${data.id}` });
      const unsure = (why) => new Error(`the upload did not finish (${why}); a lookup settles whether it arrived`);
      let offset = 0;
      let last;
      for (let round = 0; round <= retries; round += 1) {
        if (round > 0) {
          await sleep(retryDelayMs * 2 ** (round - 1));
          let state;
          try {
            state = await exchange(provider, session, {
              method: 'PUT', token: accessToken, body: '', headers: { 'content-range': `bytes */${total}` }, timeoutMs: callTimeoutMs,
            });
          } catch (error) {
            last = error;
            continue;
          }
          if (finished(state)) return result(state);
          if (state.status === 308) {
            const range = /^bytes=0-(\d+)$/.exec(state.headers.get('range') ?? '');
            offset = range ? Number(range[1]) + 1 : 0;
          } else if (state.status >= 500) {
            last = failure(state);
            continue;
          } else {
            // An expired session, an expired token, any other refusal now.
            throw unsure(failure(state).message);
          }
        }
        let answer;
        try {
          answer = await exchange(provider, session, {
            method: 'PUT',
            token: accessToken,
            timeoutMs: uploadTimeoutMs,
            body: video.subarray(offset),
            headers: { 'content-type': 'video/mp4', ...(offset && { 'content-range': `bytes ${offset}-${total - 1}/${total}` }) },
          });
        } catch (error) {
          last = error;
          continue;
        }
        if (finished(answer)) return result(answer);
        if (answer.status >= 500 || answer.status === 308) last = failure(answer);
        else throw unsure(failure(answer).message);
      }
      throw unsure(last?.message ?? 'no answer');
    },

    /**
     * Publish: the whole list of the channel's uploads is read, and every video
     * whose tags hold the exact key counts (the key is made from the item id and
     * the video's hash). One match is found; none is { found: false }; more than
     * one cannot tell and needs a person. A video YouTube failed to process, or
     * rejected, holds nothing: if it is the only match, the upload is
     * { found: false, refused: true }, with no settle time to wait.
     * Reply: our own reply under that comment, whatever its text.
     */
    async find(key, { accessToken, action = 'publish', target, env }) {
      const options = { accessToken, env };
      if (action === 'reply') return provider.findReply(target, options);
      const channel = await provider.api('channels', { part: 'contentDetails', mine: 'true' }, { ...options, what: 'a lookup' });
      const uploads = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
      if (!uploads) return {};
      const live = [];
      const dead = [];
      let pageToken;
      for (let page = 0; page < maxPages; page += 1) {
        const list = await provider.api('playlistItems', {
          part: 'contentDetails', playlistId: uploads, maxResults: '50', pageToken,
        }, { ...options, what: 'a lookup' });
        if (!Array.isArray(list.items)) return {};
        const ids = list.items.map((i) => i.contentDetails?.videoId).filter((v) => ID.test(v ?? ''));
        if (ids.length) {
          const videos = await provider.api('videos', { part: 'snippet,status', id: ids.join(','), maxResults: '50' }, { ...options, what: 'a lookup' });
          if (!Array.isArray(videos.items)) return {};
          for (const v of videos.items) {
            if (!Array.isArray(v.snippet?.tags) || !v.snippet.tags.includes(key) || !ID.test(String(v.id))) continue;
            (['failed', 'rejected'].includes(v.status?.uploadStatus) ? dead : live).push(String(v.id));
          }
        }
        pageToken = list.nextPageToken;
        if (pageToken) continue;
        const matches = [...new Set(live)];
        if (matches.length > 1) return { detail: `${matches.length} videos on YouTube carry this upload's key (${matches.join(', ')}): a person must look; delete the extra ones there, and the next run finds the one left` };
        if (matches.length === 1) return { found: true, remoteId: matches[0], url: `https://www.youtube.com/watch?v=${matches[0]}` };
        if (dead.length) return { found: false, refused: true, detail: `YouTube failed to process or rejected the upload (${[...new Set(dead)].join(', ')})` };
        return { found: false };
      }
      return { detail: 'the channel has more uploads than this lookup reads' };
    },

    async findReply(parentId, options) {
      if (!ID.test(parentId ?? '')) return {};
      const me = (await provider.api('channels', { part: 'id', mine: 'true' }, { ...options, what: 'a lookup' })).items?.[0]?.id;
      if (!me) return {};
      let pageToken;
      for (let page = 0; page < maxPages; page += 1) {
        const list = await provider.api('comments', {
          part: 'snippet', parentId, maxResults: '100', textFormat: 'plainText', pageToken,
        }, { ...options, what: 'a lookup' });
        if (!Array.isArray(list.items)) return {};
        const hit = list.items.find((c) => c.snippet?.authorChannelId?.value === me && COMMENT_ID.test(String(c.id)));
        if (hit) return { found: true, remoteId: hit.id };
        pageToken = list.nextPageToken;
        if (!pageToken) return { found: false };
      }
      return {};
    },

    /** The comment as YouTube has it: its video and its text, or null. */
    async comment(commentId, { accessToken, env }) {
      if (!ID.test(commentId ?? '')) return null;
      const data = await provider.api('commentThreads', { part: 'snippet', id: commentId, textFormat: 'plainText' }, { accessToken, env, what: 'reading the comment' });
      const thread = data.items?.[0]?.snippet;
      const text = thread?.topLevelComment?.snippet?.textOriginal;
      if (!thread?.videoId || typeof text !== 'string') return null;
      return { videoId: String(thread.videoId), text };
    },

    async reply({ accessToken, parentId, text, approvedSha256, env }) {
      // Only a top-level comment takes a reply; a reply's id has a dot.
      if (!ID.test(parentId ?? '')) throw local('not a top-level YouTube comment id');
      // The text that leaves is the text a person approved, byte for byte.
      if (typeof text !== 'string' || createHash('sha256').update(text, 'utf8').digest('hex') !== approvedSha256) {
        throw local('the reply text is not the approved text');
      }
      const data = await provider.api('comments', { part: 'snippet' }, {
        accessToken, env, method: 'POST', cost: {}, what: 'a reply', // spent by reserve()
        body: { snippet: { parentId, textOriginal: text } },
      });
      return { remoteId: data.id && String(data.id) };
    },
  };
  return provider;
}

export { QuotaError };
export default youtubeAt();
