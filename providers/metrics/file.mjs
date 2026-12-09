// Default provider: an export you downloaded yourself. No credentials, no network.
import { readRows } from '../tabular.mjs';

// The platforms do not document their header rows, so several spellings are accepted.
const COLUMNS = {
  workId: ['work id'],
  videoId: ['video id', 'content', 'post id'],
  title: ['video title', 'title'],
  platform: ['platform'],
  takenAt: ['taken at', 'snapshot date'],
  views: ['views', 'video views', 'plays'],
  likes: ['likes'],
  comments: ['comments', 'comments added'],
  shares: ['shares'],
  averageViewSeconds: ['average view duration', 'average view seconds', 'average watch time'],
  averagePercent: ['average percentage viewed (%)'],
  retention: ['retention'],
};

// Plain digits, or digits grouped by commas. "1.2K" or "1.234" are ambiguous.
function count(text, name) {
  if (!/^(\d+|\d{1,3}(,\d{3})+)$/.test(text)) throw new Error(`${name} "${text}" is not a whole number`);
  return Number(text.replaceAll(',', ''));
}

function decimal(text, name) {
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`${name} "${text}" is not a number`);
  return Number(text);
}

// Seconds, m:ss or h:mm:ss.
function duration(text) {
  if (!text.includes(':')) return decimal(text, 'average view duration');
  if (!/^\d+(:[0-5]\d){1,2}$/.test(text)) throw new Error(`average view duration "${text}" is not a time`);
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

function record(row, { platform, takenAt }) {
  const out = {
    workId: row.workId, videoId: row.videoId, title: row.title,
    platform: (row.platform ?? platform)?.toLowerCase(), takenAt: row.takenAt ?? takenAt,
  };
  if (!out.platform) throw new Error('no platform: add a "platform" column or pass --platform');
  if (!out.takenAt) throw new Error('no date: add a "taken at" column or pass --date');
  if (/^\d{4}-\d\d-\d\d$/.test(out.takenAt)) out.takenAt += 'T00:00:00Z';
  // A missing figure stays missing: it is never filled with zero.
  if (row.views === undefined) throw new Error('no views');
  out.views = count(row.views, 'views');
  for (const name of ['likes', 'comments', 'shares']) {
    if (row[name] !== undefined) out[name] = count(row[name], name);
  }
  if (row.averageViewSeconds !== undefined) out.averageViewSeconds = duration(row.averageViewSeconds);
  if (row.retention !== undefined) out.retention = decimal(row.retention, 'retention');
  else if (row.averagePercent !== undefined) out.retention = Number((decimal(row.averagePercent, 'average percentage viewed') / 100).toFixed(4));
  return out;
}

export default {
  name: 'file',
  async fetch({ path, platform, takenAt }) {
    return readRows(path, COLUMNS)
      // YouTube Studio adds a totals row.
      .filter((row) => row.videoId?.toLowerCase() !== 'total')
      .map((row, i) => {
        try {
          return record(row, { platform, takenAt });
        } catch (error) {
          throw new Error(`row ${i + 1}: ${error.message}`);
        }
      });
  },
};
