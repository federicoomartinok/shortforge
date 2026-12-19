// Reads the published top-level comments of a video with YOUR OWN API key. A key
// cannot write. OAuth is not used: the only scope documented for this call,
// youtube.force-ssl, also allows writing.
// https://developers.google.com/youtube/v3/docs/commentThreads/list
// Tested with synthetic responses in the documented shape; never run live.
import { doc } from '../../cli/lib/docs.mjs';
import { getJson, VIDEO_ID } from '../read-only-http.mjs';

const MAX_PAGES = 20;

export default {
  name: 'youtube',
  async fetch({ videoId, env = process.env, fetchImpl, warn = console.warn }) {
    const key = env.SHORTFORGE_YOUTUBE_API_KEY;
    if (!key) throw new Error(`set SHORTFORGE_YOUTUBE_API_KEY to your own API key (see ${doc('comments.md')})`);
    if (!VIDEO_ID.test(videoId ?? '')) throw new Error('youtube comments need --video <videoId>');
    const records = [];
    let pageToken;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const query = new URLSearchParams({
        part: 'snippet', videoId, maxResults: '100', textFormat: 'plainText', ...(pageToken ? { pageToken } : {}),
      });
      const body = await getJson(`https://youtube.googleapis.com/youtube/v3/commentThreads?${query}`, { 'x-goog-api-key': key }, { fetchImpl });
      for (const item of body.items ?? []) {
        const top = item.snippet?.topLevelComment;
        const text = (top?.snippet?.textOriginal ?? top?.snippet?.textDisplay)?.trim();
        if (top?.id && text) records.push({ videoId, platform: 'youtube', commentId: top.id, text });
      }
      pageToken = body.nextPageToken;
      if (!pageToken) break;
    }
    if (pageToken) warn(`warning: stopped after ${MAX_PAGES} pages (${records.length} comments); the rest were NOT read, so check them on the platform`);
    return records;
  },
};
