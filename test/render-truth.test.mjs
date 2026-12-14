// What a render leaves says the truth: an old video is not taken for the one
// just asked for, clearing up never loses a finished or a running render, and an
// upload with no known end is warned about.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logAction } from '../cli/lib/actions.mjs';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { writeWav } from '../cli/lib/engine.mjs';
import { formatPacket, logAssist, publishPacket } from '../cli/lib/publish-assist.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { sendReplies } from '../cli/lib/reply.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-truth-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

const project = temp();
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const save = (path, data) => writeFileSync(join(item, path), JSON.stringify(data));
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const tone = (frequency) => {
  const samples = Float32Array.from({ length: 24000 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * frequency * i) / 24000));
  return { samples, sampleRate: 24000 };
};
// "say" speaks any voice but "lost"; "down" never speaks; "flaky" works once.
PROVIDERS.say = {
  async synthesize({ voice }) {
    if (voice === 'lost') throw new Error('no such voice');
    return tone(220);
  },
};
PROVIDERS.down = { async synthesize() { throw new Error('service down'); } };
let flakes = false;
PROVIDERS.flaky = {
  async synthesize() {
    if (flakes) throw new Error('flaky');
    return tone(330);
  },
};

// An approved video of the current script, with its blind QA and publish plan.
async function approvedRender(options) {
  for (const file of ['approval.json', 'qa-report.json']) rmSync(join(item, file), { force: true });
  await renderItem(project, 'venus-day', options);
  save('publish-plan.json', { id: 'venus-day', posts: [{ platform: 'youtube', title: 'Venus', visibility: 'private' }] });
  approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] });
  save('qa-report.json', {
    id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256(join(item, 'out', 'video.mp4')), verdict: 'pass',
    checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }],
  });
  assert.deepEqual(checkWork(project).errors, []);
  publishPacket(project, 'venus-day', 'youtube');
}

const refused = /did not finish, so this is still the previous video/;
// The video, its approval and the publish log stay exactly as they were.
const records = () => ['out/video.mp4', 'approval.json', 'actions.log']
  .map((path) => join(item, path)).map((file) => (existsSync(file) ? sha256(file) : null));
function assertRefused() {
  const before = records();
  assert.match(checkWork(project).errors.join('\n'), refused);
  assert.throws(() => publishPacket(project, 'venus-day', 'youtube'), refused);
  assert.throws(() => approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] }), refused);
  // It says why and how to go on.
  assert.match(checkWork(project).errors.join('\n'), /run that render again, or render with the previous voice/);
  assert.deepEqual(records(), before);
}

test('a failed render with another --tts or --voice leaves nothing to approve or publish', async () => {
  await approvedRender({ tts: 'say' });
  logAction(project, { who: 'assist:browser', action: 'browser-publish', network: 'youtube', id: 'venus-day', videoSha256: sha256(join(item, 'out', 'video.mp4')), state: 'submitted' });
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'down' }), /service down/);
  assertRefused();
  // A render that works ends it.
  await approvedRender({ tts: 'say' });
  await assert.rejects(renderItem(project, 'venus-day', { voice: 'lost' }), /no such voice/);
  assertRefused();
  await approvedRender({ tts: 'say' });
});

test('what was already uploaded can still be logged and answered after a failed render', async () => {
  await approvedRender({ tts: 'say' });
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'down' }), /service down/);
  assertRefused();
  logAssist(project, 'venus-day', 'youtube', { state: 'confirmed', detail: 'video id abc', env: {} });
  // Replies stop at the next thing they need, not at the unfinished render.
  await assert.rejects(sendReplies(project, 'venus-day', { network: 'youtube', env: { SHORTFORGE_HOME: temp() } }), /replies\.json is missing or not valid/);
  rmSync(join(item, 'actions.log'));
  rmSync(join(project, 'memory', 'actions.log'));
  await approvedRender({ tts: 'say' });
});

test('a failed render of another --audio does too, also a new take under the same name', async () => {
  const take = join(temp(), 'take.wav');
  const second = tone(440).samples;
  const samples = Float32Array.from({ length: 24000 * 8 }, (_, i) => second[i % 24000]);
  writeWav(take, samples, 24000);
  await approvedRender({ audio: take });
  writeFileSync(take, 'a new take, cut short');
  await assert.rejects(renderItem(project, 'venus-day', { audio: take }), /cannot read the audio file/);
  assertRefused();
});

test('a render that fails with the same voice as before changes nothing', async () => {
  await approvedRender({ tts: 'flaky' });
  flakes = true;
  await assert.rejects(renderItem(project, 'venus-day'), /flaky/);
  assert.deepEqual(checkWork(project).errors, []);
  flakes = false;
});

test('clearing up leaves a render still running, and the files of a swap that did not come back', async () => {
  const kept = join(item, 'out', '.staging-kept', 'old', 'out', 'video.mp4');
  mkdirSync(join(kept, '..'), { recursive: true });
  writeFileSync(kept, 'the only copy');
  const dead = join(item, 'out', '.staging-dead');
  mkdirSync(dead);

  let release;
  let started;
  const waiting = new Promise((resolve) => { release = resolve; });
  const running = new Promise((resolve) => { started = resolve; });
  PROVIDERS.slow = {
    async synthesize() {
      started();
      await waiting;
      return tone(550);
    },
  };
  const slow = renderItem(project, 'venus-day', { tts: 'slow' });
  slow.catch(() => {});
  await running;
  await renderItem(project, 'venus-day', { tts: 'say' });
  release();
  await slow;
  assert.equal(readFileSync(kept, 'utf8'), 'the only copy');
  assert.equal(existsSync(dead), false);
});

test('a leftover that cannot be removed does not fail a render that worked', {
  skip: process.platform === 'win32' && 'a folder cannot be locked with file modes on Windows',
}, async (t) => {
  const locked = join(item, 'out', '.staging-locked', 'sub');
  mkdirSync(locked, { recursive: true });
  writeFileSync(join(locked, 'file'), 'x');
  chmodSync(locked, 0o500);
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  try {
    const result = await renderItem(project, 'venus-day', { tts: 'say' });
    assert.ok(existsSync(result.video ?? Object.values(result)[0]));
    assert.match(warnings.join('\n'), /could not remove .*\.staging-locked/);
  } finally {
    chmodSync(locked, 0o700);
  }
});

for (const state of ['submitted', 'unknown']) {
  test(`publish-plan warns of an upload only logged as ${state}`, () => {
    const root = temp();
    const work = join(root, 'work', 'demo');
    mkdirSync(join(work, 'out'), { recursive: true });
    const video = 'not a real video, just bytes';
    const hash = (algorithm, text) => createHash(algorithm).update(text).digest('hex');
    writeFileSync(join(work, 'out', 'video.mp4'), video);
    const plan = JSON.stringify({ id: 'demo', posts: [{ platform: 'youtube', title: 'Rain', visibility: 'private' }] });
    writeFileSync(join(work, 'publish-plan.json'), plan);
    writeFileSync(join(work, 'qa-report.json'), JSON.stringify({
      id: 'demo', video: 'out/video.mp4', videoSha256: hash('sha256', video), verdict: 'pass', checks: [{ question: 'q', answer: 'yes', evidence: 'e' }],
    }));
    writeFileSync(join(work, 'approval.json'), JSON.stringify({
      id: 'demo', approvedBy: 'test', approvedAt: '2027-01-01T00:00:00Z', video: 'out/video.mp4',
      videoSha1: hash('sha1', video), videoSha256: hash('sha256', video), platforms: ['youtube'], publishPlanSha256: hash('sha256', plan),
    }));
    const first = () => formatPacket(publishPacket(root, 'demo', 'youtube', { env: {}, check: () => ({ errors: [] }) })).split('\n')[0];
    logAction(root, { who: 'assist:browser', action: 'browser-publish', network: 'youtube', id: 'demo', videoSha256: hash('sha256', video), state });
    assert.match(first(), new RegExp(`^WARNING: an upload of this video to youtube was logged as ${state}`));
    // A comment reply is not an upload: it neither raises this warning nor hides it.
    const reply = (ending) => logAction(root, { who: 'cli', action: 'reply', network: 'youtube', id: 'demo', videoSha256: hash('sha256', video), state: ending });
    reply('failed');
    assert.match(first(), /^WARNING: an upload of this video/);
    rmSync(join(work, 'actions.log'));
    rmSync(join(root, 'memory', 'actions.log'));
    reply('unknown');
    assert.doesNotMatch(first(), /^WARNING/);
  });
}
