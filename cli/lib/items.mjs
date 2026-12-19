// Finds which work item an exported row belongs to.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readActions } from './actions.mjs';

export function readJson(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

export function itemIds(root) {
  const work = join(root, 'work');
  if (!existsSync(work)) return [];
  return readdirSync(work, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

const plain = (text) => text?.trim().toLowerCase();

// Where a link to a post carries its video id, per network.
const IN_LINK = {
  youtube: /(?:youtu\.be\/|\/shorts\/|[?&]v=|studio\.youtube\.com\/video\/)([\w-]{11})(?![\w-])/,
  tiktok: /\/video\/(\d+)/,
  instagram: /\/(?:reels?|p)\/([\w-]+)/,
  facebook: /(?:\/reel\/|\/videos\/|[?&]v=)(\d+)/,
};

// What "publish-log" noted for a video published from the browser: the id in its
// link, or a detail that is just the id. An id logged for two items names neither.
function logged(root, ids) {
  const found = new Map();
  for (const line of readActions(root)) {
    if (line.action !== 'browser-publish' || line.state === 'failed' || !ids.includes(line.id)) continue;
    const bare = /^[\w-]+$/.test(line.detail ?? '') ? line.detail : undefined;
    for (const video of [line.url?.match(IN_LINK[line.network])?.[1], bare]) {
      if (!video) continue;
      const key = `${line.network} ${video}`;
      found.set(key, found.has(key) && found.get(key) !== line.id ? null : line.id);
    }
  }
  return found;
}

/**
 * Returns a function record -> item id or null. Order: the forced id, the
 * record's own work id, the uploaded video id, then an exact title.
 */
function matcher(root, forced) {
  const ids = itemIds(root);
  if (forced && !ids.includes(forced)) throw new Error(`no work item "${forced}"`);
  const byVideo = logged(root, ids);
  const byTitle = new Map();
  for (const id of ids) {
    const dir = join(root, 'work', id);
    for (const result of readJson(join(dir, 'publication.json'))?.results ?? []) {
      if (result.remoteId) byVideo.set(`${result.platform} ${result.remoteId}`, id);
    }
    for (const file of ['idea.json', 'script.json']) {
      const title = plain(readJson(join(dir, file))?.title);
      // A title shared by two items identifies neither.
      if (title) byTitle.set(title, byTitle.has(title) && byTitle.get(title) !== id ? null : id);
    }
  }
  return (record) => {
    if (forced) return forced;
    if (record.workId) return ids.includes(record.workId) ? record.workId : null;
    return byVideo.get(`${record.platform} ${record.videoId}`) ?? byTitle.get(plain(record.title)) ?? null;
  };
}

/** Groups records by item; the rest are reported, never guessed. */
export function group(root, records, forced) {
  const other = forced && records.find((r) => r.workId && r.workId !== forced);
  if (other) throw new Error(`--id is "${forced}" but a row says work id "${other.workId}"; remove --id or those rows`);
  if (forced && new Set(records.map((r) => r.videoId ?? r.title).filter(Boolean)).size > 1) {
    throw new Error('--id would put several videos in one item; remove it or export one video');
  }
  const find = matcher(root, forced);
  const items = new Map();
  const unmatched = [];
  for (const record of records) {
    const id = find(record);
    if (!id) unmatched.push(record);
    else items.set(id, [...(items.get(id) ?? []), record]);
  }
  return { items, unmatched };
}
