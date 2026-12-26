// Renders for real (no media is committed) and verifies the output with check.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { loadPlatform, selectProfile } from '../cli/lib/platforms.mjs';
import { publishPacket } from '../cli/lib/publish-assist.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { writeWav } from '../engine/audio.mjs';
import { chunks } from '../engine/draw.mjs';
import { probe } from '../engine/ffmpeg.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';
import { passBlindQa, sheetChecks } from './fixtures/blind-qa.mjs';

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'sf-render-'));
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const json = (path) => JSON.parse(readFileSync(join(item, path), 'utf8'));
const save = (path, data) => writeFileSync(join(item, path), JSON.stringify(data));
after(() => rmSync(project, { recursive: true, force: true }));

// A tone stands in for a voice, to exercise the mix and loudness path.
PROVIDERS.tone = {
  async synthesize() {
    const samples = Float32Array.from({ length: 24000 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 440 * i) / 24000));
    return { samples, sampleRate: 24000 };
  },
};

test('silent render: 1080x1920 files, timing in the plan, check passes with a note', async () => {
  const result = await renderItem(project, 'venus-day', { tts: 'silent' });
  for (const file of Object.values(result)) assert.ok(existsSync(file), file);
  const info = probe(result.mp4);
  assert.deepEqual([info.width, info.height, info.fps, info.hasAudio], [1080, 1920, 30, true]);
  const planned = json('render-plan.json').scenes.reduce((sum, s) => sum + s.seconds, 0);
  assert.ok(Math.abs(info.seconds - planned) < 0.2, `${info.seconds} vs ${planned}`);

  const { errors, notes } = checkWork(project);
  assert.deepEqual(errors, []);
  assert.match(notes.join(), /silent draft/);
});

test('approve records the owner and the video hashes, and check accepts it', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  const sha = (name) => createHash(name).update(readFileSync(join(item, 'out', 'video.mp4'))).digest('hex');
  passBlindQa(project, 'venus-day');
  approve(project, 'venus-day', { platforms: ['youtube'], by: 'test' });
  const approval = json('approval.json');
  assert.equal(approval.approvedBy, 'test');
  assert.equal(approval.videoSha1, sha('sha1'));
  assert.equal(approval.videoSha256, sha('sha256'));
  assert.equal(approval.seal, undefined);
  assert.deepEqual(checkWork(project).errors, []);
  // The texts to publish are approved with the video: their hash is recorded.
  const plan = { id: 'venus-day', posts: [{ platform: 'youtube', title: 'Venus', visibility: 'private' }] };
  save('publish-plan.json', { ...plan, posts: [{ ...plan.posts[0], platform: 'tiktok' }] });
  approve(project, 'venus-day', { by: 'test' });
  assert.deepEqual(json('approval.json').platforms, ['tiktok']);
  save('publish-plan.json', plan);
  approve(project, 'venus-day', { by: 'test' });
  assert.equal(json('approval.json').publishPlanSha256, createHash('sha256').update(readFileSync(join(item, 'publish-plan.json'))).digest('hex'));
  rmSync(join(item, 'publish-plan.json'));
  // With no plan, the idea supplies the default. All four still work explicitly.
  approve(project, 'venus-day', { by: 'test' });
  assert.deepEqual(json('approval.json').platforms, ['youtube']);
  approve(project, 'venus-day', { by: 'test', platforms: ['youtube', 'tiktok', 'instagram', 'facebook'] });
  assert.deepEqual(json('approval.json').platforms, ['youtube', 'tiktok', 'instagram', 'facebook']);
  // The video changes after approval: check says so.
  writeFileSync(join(item, 'approval.json'), JSON.stringify({ ...approval, videoSha1: '0'.repeat(40) }));
  assert.match(checkWork(project).errors.join(), /changed after approval/);
  for (const file of ['approval.json', 'qa-report.json']) rmSync(join(item, file));
  await renderItem(project, 'venus-day', { tts: 'silent' });
});

test('a silent draft cannot be approved', () => {
  save('approval.json', {
    id: 'venus-day', approvedBy: 'owner', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4',
    videoSha1: createHash('sha1').update(readFileSync(join(item, 'out', 'video.mp4'))).digest('hex'),
    videoSha256: json('out/textBoxes.json').videoSha256, platforms: ['youtube'],
  });
  assert.match(checkWork(project).errors.join(), /silent draft cannot be approved/);
  rmSync(join(item, 'approval.json'));
});

test('--audio: your own recording is cut into the scenes and used as the voice', async () => {
  const wav = join(project, 'own.wav');
  const samples = Float32Array.from({ length: 24000 * 6 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 330 * i) / 24000));
  writeWav(wav, samples, 24000);
  const { mp4 } = await renderItem(project, 'venus-day', { audio: wav });
  const plan = json('render-plan.json');
  assert.deepEqual(plan.voice, { provider: 'file', name: 'own.wav' });
  assert.ok(Math.abs(plan.scenes.reduce((sum, scene) => sum + scene.seconds, 0) - 6) < 0.05);
  assert.ok(Math.abs(probe(mp4).lufs + 14) <= 1);
  assert.deepEqual(checkWork(project).errors, []);
  // Rendering again without it must not fall back to silence by accident.
  await assert.rejects(renderItem(project, 'venus-day', {}), /pass --audio/);
  await assert.rejects(renderItem(project, 'venus-day', { audio: wav, tts: 'silent' }), /not both/);
  await assert.rejects(renderItem(project, 'venus-day', { audio: join(project, 'missing.wav') }), /no such audio file/);
  await renderItem(project, 'venus-day', { tts: 'silent' });
});

test('a voice of your own: tts/<name>.mjs in the project plugs in; an unknown voice says how', async () => {
  mkdirSync(join(project, 'tts'), { recursive: true });
  writeFileSync(join(project, 'tts', 'mine.mjs'), 'export async function synthesize() { return { samples: new Float32Array(12000), sampleRate: 24000 }; }');
  await renderItem(project, 'venus-day', { tts: 'mine' });
  assert.equal(json('render-plan.json').voice.provider, 'mine');
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'nope' }), /unknown voice "nope".*tts\/nope\.mjs/);
  await assert.rejects(renderItem(project, 'venus-day', { tts: '../x' }), /unknown voice/);
  await renderItem(project, 'venus-day', { tts: 'silent' });
});

test('qa-input holds only the sheet pages, cover and metadata, with no script text', () => {
  const folder = prepareQa(project, 'venus-day');
  const { sheetPages } = JSON.parse(readFileSync(join(folder, 'video.json'), 'utf8'));
  assert.deepEqual(readdirSync(folder).sort(), ['cover.jpg', ...sheetPages.map((page) => page.file), 'video.json']);
  const info = readFileSync(join(folder, 'video.json'), 'utf8');
  for (const scene of json('script.json').scenes) assert.ok(!info.includes(scene.narration));
});

test('check rejects stale text boxes and a hidden text', () => {
  const boxes = json('out/textBoxes.json');
  save('out/textBoxes.json', { ...boxes, videoSha256: '0'.repeat(64), boxes: boxes.boxes.filter((b) => b.scene !== 's2') });
  const errors = checkWork(project).errors.join('\n');
  assert.match(errors, /different video/);
  assert.match(errors, /scene s2: the caption shown does not match/);
  save('out/textBoxes.json', boxes);
});

test('voiced render: loudness lands on target and layers chosen earlier are kept', async () => {
  const plan = json('render-plan.json');
  plan.scenes[0].layers = [{ type: 'background', color: '#101010' }, { type: 'caption' }];
  save('render-plan.json', plan);
  const { mp4 } = await renderItem(project, 'venus-day', { tts: 'tone' });
  const { lufs } = probe(mp4);
  assert.ok(Math.abs(lufs + 14) <= 1, `${lufs} LUFS`);
  assert.deepEqual(json('render-plan.json').scenes[0].layers, plan.scenes[0].layers);
  const { errors, notes } = checkWork(project);
  assert.deepEqual(errors, []);
  assert.deepEqual(notes, []);
});

test('check rejects a render whose script or plan changed afterwards', () => {
  const script = json('script.json');
  const edited = structuredClone(script);
  edited.scenes[1].narration = edited.scenes[1].narration.replace('243', '244');
  save('script.json', edited);
  const errors = checkWork(project).errors.join('\n');
  assert.match(errors, /changed since this render/);
  assert.match(errors, /scene s2: the caption shown does not match/);
  save('script.json', script);

  const plan = json('render-plan.json');
  save('render-plan.json', { ...plan, scenes: plan.scenes.map((s) => ({ ...s, layers: [...s.layers].reverse() })) });
  assert.match(checkWork(project).errors.join(), /changed since this render/);
  save('render-plan.json', plan);
  assert.deepEqual(checkWork(project).errors, []);
});

test('a render that fails keeps the previous video, and nobody takes it for the new one', async () => {
  // An approved video of the current script, with its blind QA and publish plan.
  await renderItem(project, 'venus-day', { tts: 'tone' });
  const videoSha256 = createHash('sha256').update(readFileSync(join(item, 'out', 'video.mp4'))).digest('hex');
  save('publish-plan.json', { id: 'venus-day', posts: [{ platform: 'youtube', title: 'Venus', visibility: 'private' }] });
  prepareQa(project, 'venus-day');
  save('qa-report.json', { id: 'venus-day', video: 'out/video.mp4', videoSha256, verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...sheetChecks(item)] });
  approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] });
  assert.deepEqual(checkWork(project).errors, []);
  publishPacket(project, 'venus-day', 'youtube');

  const original = readFileSync(join(item, 'script.json'));
  const broken = json('script.json');
  broken.scenes[0].narration = 'x'.repeat(400);
  save('script.json', broken);
  const snapshot = () => readdirSync(item, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((file) => `${file} ${createHash('sha256').update(readFileSync(file)).digest('hex')}`);
  const before = snapshot();
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'tone' }), /does not fit[\s\S]*video\.mp4 is still the previous video/);
  // The only file a failed render adds is the word of what it did.
  const attempt = (line) => line.startsWith(join(item, 'out', 'render-attempt.json'));
  const left = snapshot();
  assert.equal(left.filter(attempt).length, 1);
  assert.deepEqual(left.filter((line) => !attempt(line)), before);

  const stale = /the script, plan or images changed since this render/;
  assert.match(checkWork(project).errors.join('\n'), stale);
  assert.throws(() => approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] }), stale);
  assert.throws(() => prepareQa(project, 'venus-day'), /video\.mp4 is out of date/);
  assert.throws(() => publishPacket(project, 'venus-day', 'youtube'), stale);
  assert.deepEqual(snapshot(), left);

  // With the script back as it was, the video and its approval hold again.
  writeFileSync(join(item, 'script.json'), original);
  assert.deepEqual(checkWork(project).errors, []);
  assert.equal(publishPacket(project, 'venus-day', 'youtube').video.sha256, videoSha256);
  for (const file of ['publish-plan.json', 'qa-report.json', 'approval.json']) rmSync(join(item, file));
});

test('render refuses an image without a license file', async () => {
  const plan = json('render-plan.json');
  plan.scenes[0].layers.push({ type: 'image', asset: 'assets/none.png' });
  save('render-plan.json', plan);
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'silent' }), /no license file/);
});

test('common safe area is the intersection of the platforms', () => {
  const names = ['youtube-shorts', 'tiktok', 'reels'];
  const common = loadPlatform(project, 'common');
  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.equal(common.safeArea[side], Math.max(...names.map((n) => loadPlatform(project, n).safeArea[side])), side);
  }
  assert.equal(common.seconds.max, Math.min(...names.map((n) => loadPlatform(project, n).seconds.max)));
  assert.equal(selectProfile(project, { platforms: ['tiktok'] }).safeArea.bottom, 440);
});

test('captions keep every word', () => {
  const text = 'One two three, four five six seven eight nine ten. Eleven!';
  const parts = chunks(text);
  assert.equal(parts.join(' '), text);
  assert.ok(parts.every((p) => p.split(' ').length <= 7));
});
