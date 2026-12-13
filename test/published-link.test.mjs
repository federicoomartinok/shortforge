// What was published by hand is found again when its figures are imported.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importMetrics, report } from '../cli/lib/metrics.mjs';
import { logAssist } from '../cli/lib/publish-assist.mjs';

const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-link-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });
const VIDEO = 'not a real video, just bytes';
const sha = (name) => createHash(name).update(VIDEO).digest('hex');
const NETWORKS = ['youtube', 'tiktok', 'instagram', 'facebook'];

// Items ready to be published: approved, with a passing blind QA.
function project(...ids) {
  const root = temp();
  for (const id of ids) {
    const item = join(root, 'work', id);
    mkdirSync(join(item, 'out'), { recursive: true });
    const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
    writeFileSync(join(item, 'out', 'video.mp4'), VIDEO);
    const plan = JSON.stringify({ id, posts: NETWORKS.map((platform) => ({ platform, title: `${id} title`, visibility: 'private' })) });
    writeFileSync(join(item, 'publish-plan.json'), plan);
    save('qa-report.json', { id, video: 'out/video.mp4', videoSha256: sha('sha256'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }] });
    save('approval.json', {
      id, approvedBy: 'Tester', approvedAt: '2027-01-01T00:00:00Z', video: 'out/video.mp4', videoSha1: sha('sha1'),
      videoSha256: sha('sha256'), platforms: NETWORKS, publishPlanSha256: createHash('sha256').update(plan).digest('hex'),
    });
  }
  return root;
}
// The real check analyzes the video with ffmpeg; it is not what is tested here.
const log = (root, id, network, fields) => logAssist(root, id, network, { state: 'confirmed', env: { SHORTFORGE_HOME: temp() }, check: () => ({ errors: [] }), ...fields });
// An export whose titles say nothing about which work item each video is.
function exported(root, rows) {
  const path = join(root, 'export.csv');
  writeFileSync(path, ['Content,Video title,Views', ...rows.map(([id, views], i) => `${id},Renamed on the site ${i},${views}`)].join('\n'));
  return path;
}
const load = (root, platform, rows) => importMetrics(root, { path: exported(root, rows), platform, takenAt: '2027-01-05' });
const views = (root, id) => JSON.parse(readFileSync(join(root, 'work', id, 'metrics.json'), 'utf8')).snapshots.map((s) => s.views);

test('from the publish log to the report: the logged link identifies the video', async () => {
  const root = project('rain', 'snow');
  log(root, 'rain', 'youtube', { url: 'https://youtu.be/AbC123_xy-9' });
  log(root, 'snow', 'youtube', { url: 'https://www.youtube.com/shorts/ZyX987_ab-1?feature=share' });
  const result = await load(root, 'youtube', [['AbC123_xy-9', 120], ['ZyX987_ab-1', 45]]);
  assert.deepEqual(result.unmatched, []);
  assert.deepEqual([views(root, 'rain'), views(root, 'snow')], [[120], [45]]);
  assert.match(readFileSync(report(root, { until: '2027-01-05' }).path, 'utf8'), /\| rain \| youtube \| 2027-01-05 \| 120 \|/);
});

test('every link form of each network, or the id given as detail', async () => {
  for (const [network, fields, id] of [
    ['youtube', { url: 'https://www.youtube.com/watch?v=AbC123_xy-9' }, 'AbC123_xy-9'],
    ['youtube', { url: 'https://studio.youtube.com/video/AbC123_xy-9/edit' }, 'AbC123_xy-9'],
    ['youtube', { detail: 'AbC123_xy-9' }, 'AbC123_xy-9'],
    ['tiktok', { url: 'https://www.tiktok.com/@channel/video/7300000000000000001' }, '7300000000000000001'],
    ['instagram', { url: 'https://www.instagram.com/reel/CxY_12-ab/' }, 'CxY_12-ab'],
    ['facebook', { url: 'https://www.facebook.com/reel/1234567890123' }, '1234567890123'],
    // A video scheduled from the browser may never get a "confirmed" line.
    ['youtube', { state: 'scheduled', url: 'https://youtu.be/AbC123_xy-9' }, 'AbC123_xy-9'],
    // Where the export's number is not in the link, both are logged.
    ['instagram', { url: 'https://www.instagram.com/reel/CxY_12-ab/', detail: '17900000000000001' }, '17900000000000001'],
  ]) {
    const root = project('rain');
    log(root, 'rain', network, fields);
    const result = await load(root, network, [[id, 7]]);
    assert.deepEqual(result.unmatched, [], `${network} ${fields.url ?? fields.detail}`);
  }
});

test('nothing is guessed: a failed upload, a sentence, or one video logged for two items', async () => {
  const root = project('rain', 'snow');
  log(root, 'rain', 'youtube', { state: 'failed', url: 'https://youtu.be/AbC123_xy-9' });
  log(root, 'rain', 'youtube', { detail: 'see it in the content list' });
  log(root, 'rain', 'youtube', { url: 'https://youtu.be/ZyX987_ab-1' });
  log(root, 'snow', 'youtube', { url: 'https://youtu.be/ZyX987_ab-1' });
  const result = await load(root, 'youtube', [['AbC123_xy-9', 1], ['ZyX987_ab-1', 2], ['list', 3]]);
  assert.equal(result.unmatched.length, 3);
});
