// Reads one video's figures with YOUR OWN OAuth access token. Read-only scope:
//   https://www.googleapis.com/auth/yt-analytics.readonly
// https://developers.google.com/youtube/analytics/reference/reports/query
// Tested with synthetic responses in the documented shape; never run live.
import { doc } from '../../cli/lib/docs.mjs';
import { getJson, VIDEO_ID } from '../read-only-http.mjs';

const FIELDS = {
  views: 'views', likes: 'likes', comments: 'comments', shares: 'shares',
  averageViewDuration: 'averageViewSeconds', averageViewPercentage: 'retention',
};
const DAY = /^\d{4}-\d\d-\d\d$/;

export default {
  name: 'youtube-analytics',
  async fetch({ videoId, since, until, takenAt, env = process.env, fetchImpl }) {
    const token = env.SHORTFORGE_YOUTUBE_TOKEN;
    if (!token) throw new Error(`set SHORTFORGE_YOUTUBE_TOKEN to your own access token (see ${doc('metrics.md')})`);
    if (!VIDEO_ID.test(videoId ?? '')) throw new Error('youtube-analytics needs --video <videoId>');
    if (!DAY.test(since ?? '') || !DAY.test(until ?? '')) throw new Error('youtube-analytics needs --since YYYY-MM-DD');
    const query = new URLSearchParams({
      ids: 'channel==MINE', startDate: since, endDate: until,
      metrics: Object.keys(FIELDS).join(','), filters: `video==${videoId}`,
    });
    const body = await getJson(`https://youtubeanalytics.googleapis.com/v2/reports?${query}`, { authorization: `Bearer ${token}` }, { fetchImpl });
    const row = body.rows?.[0];
    if (!row) throw new Error('YouTube returned no data for this video and dates');
    const out = { videoId, platform: 'youtube', takenAt };
    body.columnHeaders.forEach(({ name }, i) => {
      if (Object.hasOwn(FIELDS, name) && typeof row[i] === 'number') out[FIELDS[name]] = row[i];
    });
    if (out.views === undefined) throw new Error('YouTube returned no views column');
    if (out.retention !== undefined) out.retention = Number((out.retention / 100).toFixed(4));
    return [out];
  },
};
