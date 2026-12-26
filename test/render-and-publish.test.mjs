// A failed render keeps what was there, publish-plan says when the video is
// already on a network, and the gates check only the video they were asked for.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logAction } from '../cli/lib/actions.mjs';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { formatPacket, publishPacket } from '../cli/lib/publish-assist.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem, swapIn } from '../cli/lib/render.mjs';
import { runDue, schedule } from '../cli/lib/schedule.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';
import { passBlindQa } from './fixtures/blind-qa.mjs';

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-again-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

const project = temp();
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const json = (path) => JSON.parse(readFileSync(join(item, path), 'utf8'));
const save = (path, data) => writeFileSync(join(item, path), JSON.stringify(data));
const hash = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');

// Every file of the item with its hash.
const snapshot = () => Object.fromEntries(readdirSync(item, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort()
  .map((file) => [file.slice(item.length + 1).replaceAll('\\', '/'), hash('sha256', readFileSync(file))]));

const tone = (frequency) => ({
  async synthesize() {
    const samples = Float32Array.from({ length: 12000 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * frequency * i) / 24000));
    return { samples, sampleRate: 24000 };
  },
});
PROVIDERS.low = tone(220);
PROVIDERS.high = tone(880);
let spoken = 0;
PROVIDERS.breaks = {
  async synthesize(request) {
    spoken += 1;
    if (spoken > 1) throw new Error('out of memory');
    return tone(440).synthesize(request);
  },
};

test('a render that fails at any step leaves the previous files as they were', async () => {
  await renderItem(project, 'venus-day', { tts: 'low' });
  prepareQa(project, 'venus-day');
  const before = snapshot();
  for (const path of ['out/video.mp4', 'out/sheet.jpg', 'out/cover.jpg', 'out/textBoxes.json', 'render-plan.json']) assert.ok(before[path], path);
  assert.ok(Object.keys(before).some((path) => path.startsWith('qa-input/')));

  // The only file a failed render adds is the word of what it did.
  const left = () => {
    const { 'out/render-attempt.json': attempt, ...rest } = snapshot();
    assert.ok(attempt);
    assert.equal(json('out/render-attempt.json').status, 'failed');
    return rest;
  };
  // The voice, on its second scene.
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'breaks' }), /out of memory/);
  assert.deepEqual(left(), before);

  // Your own recording that cannot be read.
  const broken = join(project, 'broken.wav');
  writeFileSync(broken, 'not audio');
  await assert.rejects(renderItem(project, 'venus-day', { audio: broken }));
  assert.deepEqual(left(), before);

  // The video step, after the voice worked.
  const plan = json('render-plan.json');
  const layers = structuredClone(plan);
  layers.scenes[0].layers.push({ type: 'image', asset: 'assets/missing.png' });
  save('render-plan.json', layers);
  const edited = snapshot();
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'high' }), /license|missing/);
  assert.deepEqual(snapshot(), edited);
  save('render-plan.json', plan);
});

test('a render that works replaces everything, and the old approval no longer holds', async () => {
  // The last test ended on a failed render with another voice, so the old video
  // cannot be approved until a render works again.
  await renderItem(project, 'venus-day', { tts: 'low' });
  passBlindQa(project, 'venus-day');
  approve(project, 'venus-day', { by: 'owner', platforms: ['youtube'] });
  const before = snapshot();
  const result = await renderItem(project, 'venus-day', { tts: 'high' });
  const after = snapshot();
  for (const file of Object.values(result)) assert.ok(existsSync(file) && file.startsWith(join(item, 'out')), file);
  for (const path of ['out/video.mp4', 'out/audio/1.wav', 'out/textBoxes.json', 'render-plan.json']) assert.notEqual(after[path], before[path], path);
  assert.deepEqual(Object.keys(after).filter((path) => path.startsWith('qa-input/') || path.includes('.staging')), []);
  assert.deepEqual(readdirSync(join(item, 'out')).filter((name) => name.startsWith('.')), []);
  assert.equal(json('out/textBoxes.json').videoSha256, after['out/video.mp4']);
  const log = json('out/render-log.json');
  assert.deepEqual([log.engine, log.videoSha256, log.stages.map((s) => s.stage)], ['built-in', after['out/video.mp4'], ['voice', 'render']]);
  assert.match(checkWork(project).errors.join('\n'), /approval\.json: video changed after approval/);
});

test('a file that cannot be replaced brings the previous ones back', () => {
  const work = temp();
  const stage = join(work, 'out', '.staging-x');
  const files = ['qa-input/sheet.jpg', 'out/video.mp4', 'out/sheet.jpg', 'render-plan.json'];
  for (const [root, text] of [[work, 'old'], [stage, 'new']]) {
    for (const file of files.slice(root === stage ? 1 : 0)) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), text);
    }
  }
  // The sheet is held open, as far as the move is concerned.
  const rename = (from, to) => {
    if (from === join(work, 'out/sheet.jpg')) throw new Error('EBUSY');
    renameSync(from, to);
  };
  assert.throws(() => swapIn(work, stage, rename), /EBUSY/);
  for (const file of files) assert.equal(readFileSync(join(work, file), 'utf8'), 'old', file);
  // One file that cannot go back does not stop the rest from going back.
  const stuck = (from, to) => {
    if (from === join(work, 'out/sheet.jpg') || to === join(work, 'out/video.mp4') && from.includes('old')) throw new Error('EBUSY');
    renameSync(from, to);
  };
  assert.throws(() => swapIn(work, stage, stuck), /could not be put back/);
  assert.equal(readFileSync(join(work, 'qa-input/sheet.jpg'), 'utf8'), 'old');
});

// An item that makes "check" itself fail: its video is a folder.
function breakNeighbour(root) {
  const other = join(root, 'work', 'other');
  mkdirSync(join(other, 'out', 'video.mp4'), { recursive: true });
  writeFileSync(join(other, 'qa-report.json'), JSON.stringify({
    id: 'other', video: 'out/video.mp4', videoSha256: '0'.repeat(64), verdict: 'pass', checks: [{ question: 'q', answer: 'yes', evidence: 'e' }],
  }));
}

test('check for one video looks at that one; without an id, at all of them', () => {
  const root = temp();
  for (const id of ['a', 'b']) {
    mkdirSync(join(root, 'work', id), { recursive: true });
    writeFileSync(join(root, 'work', id, 'state.json'), '{ broken');
  }
  const only = checkWork(root, { id: 'a' });
  assert.equal(only.items, 1);
  assert.deepEqual(only.errors.filter((error) => !error.startsWith('work/a/')), []);
  assert.ok(only.errors.length);
  const all = checkWork(root);
  assert.equal(all.items, 2);
  assert.ok(all.errors.some((error) => error.startsWith('work/b/')));
});

test('approve checks only the video asked for', async () => {
  await renderItem(project, 'venus-day', { tts: 'low' });
  rmSync(join(item, 'approval.json'), { force: true });
  breakNeighbour(project);
  try {
    passBlindQa(project, 'venus-day');
    assert.ok(existsSync(approve(project, 'venus-day', { by: 'owner', platforms: ['youtube'] })));
  } finally {
    rmSync(join(project, 'work', 'other'), { recursive: true, force: true });
  }
});

const PLAN = { id: 'demo', posts: [{ platform: 'youtube', title: 'Rain', visibility: 'private' }, { platform: 'tiktok', title: 'Rain', visibility: 'draft' }] };
const VIDEO = 'not a real video, just bytes';
const SHA = hash('sha256', VIDEO);

function approved(id = 'demo') {
  const root = temp();
  const work = join(root, 'work', id);
  mkdirSync(join(work, 'out'), { recursive: true });
  writeFileSync(join(work, 'out', 'video.mp4'), VIDEO);
  const plan = JSON.stringify({ ...PLAN, id });
  writeFileSync(join(work, 'publish-plan.json'), plan);
  writeFileSync(join(work, 'qa-report.json'), JSON.stringify({
    id, video: 'out/video.mp4', videoSha256: SHA, verdict: 'pass', checks: [{ question: 'q', answer: 'yes', evidence: 'e', blocking: true }],
  }));
  writeFileSync(join(work, 'approval.json'), JSON.stringify({
    id, approvedBy: 'owner', approvedAt: '2027-01-01T00:00:00Z', video: 'out/video.mp4',
    videoSha1: hash('sha1', VIDEO), videoSha256: SHA, platforms: ['youtube', 'tiktok'], publishPlanSha256: hash('sha256', plan),
  }));
  return root;
}
const clean = () => ({ errors: [] });
const logged = (root, change) => logAction(root, {
  who: 'assist:browser', action: 'browser-publish', network: 'youtube', id: 'demo', videoSha256: SHA, state: 'confirmed', ...change,
});
const lines = (root, network = 'youtube') => formatPacket(publishPacket(root, 'demo', network, { env: {}, check: clean })).split('\n');

test('publish-plan warns at the top when this video is already scheduled or confirmed there', () => {
  const root = approved();
  const warned = () => lines(root)[0].startsWith('WARNING');
  assert.equal(warned(), false);
  logged(root, { state: 'submitted' });
  logged(root, { state: 'failed' });
  logged(root, { videoSha256: '0'.repeat(64), url: 'https://example.org/other-render' });
  logged(root, { network: 'tiktok', url: 'https://example.org/tiktok' });
  assert.equal(warned(), false);

  logged(root, { state: 'scheduled', url: 'https://example.org/watch?v=abc' });
  assert.match(lines(root)[0], /^WARNING: .*already scheduled on youtube.*https:\/\/example\.org\/watch\?v=abc/);
  logged(root, { state: 'confirmed', detail: 'video id abc' });
  assert.match(lines(root)[0], /^WARNING: .*already confirmed on youtube.*https:\/\/example\.org\/watch\?v=abc/);
  assert.equal(publishPacket(root, 'demo', 'youtube', { env: {}, check: clean }).earlier.state, 'confirmed');
  assert.match(lines(root, 'tiktok')[0], /^WARNING: .*already confirmed on tiktok/);
  logged(root, { state: 'failed' });
  assert.match(lines(root)[0], /^WARNING: .*already confirmed on youtube.*a later line says failed/);
});

test('publish-plan counts the same video published under another work item', () => {
  const root = approved();
  logged(root, { id: 'copy', detail: 'video id xyz' });
  assert.match(lines(root)[0], /^WARNING: .*already confirmed on youtube.*video id xyz/);
});

test('publish-plan and schedule ask check for that video only', async () => {
  const root = approved();
  const asked = [];
  const check = (_, options) => {
    asked.push(options.id);
    return { errors: [], notes: [] };
  };
  publishPacket(root, 'demo', 'youtube', { env: {}, check });
  const env = { SHORTFORGE_HOME: temp() };
  writeFileSync(join(root, 'work', 'demo', 'approval.json'), '{}');
  await schedule(root, 'demo', { at: '2026-01-01T10:00:00Z', network: 'fake', env });
  await runDue(root, { env, check, store: { load: async () => null } });
  assert.deepEqual(asked, ['demo', 'demo']);
});
