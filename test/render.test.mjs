// Renders for real (no media is committed) and verifies the output with check.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { loadPlatform, selectProfile } from '../cli/lib/platforms.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { chunks } from '../engine/draw.mjs';
import { probe } from '../engine/ffmpeg.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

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

test('approve writes a sealed approval that check accepts', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  const env = { SHORTFORGE_HOME: join(project, 'key') };
  const code = json('out/textBoxes.json').videoSha256.slice(0, 8);
  await approve(project, 'venus-day', { platforms: ['youtube'], by: 'test', ask: async () => code, env });
  assert.deepEqual(checkWork(project, { env }).errors, []);
  rmSync(join(item, 'approval.json'));
  await renderItem(project, 'venus-day', { tts: 'silent' });
});

test('a silent draft cannot be approved', () => {
  save('approval.json', {
    id: 'venus-day', approvedBy: 'owner', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4',
    videoSha256: json('out/textBoxes.json').videoSha256, platforms: ['youtube'],
  });
  assert.match(checkWork(project).errors.join(), /silent draft cannot be approved/);
  rmSync(join(item, 'approval.json'));
});

test('qa-input holds only the sheet, cover and metadata, with no script text', () => {
  const folder = prepareQa(project, 'venus-day');
  assert.deepEqual(readdirSync(folder).sort(), ['cover.jpg', 'sheet.jpg', 'video.json']);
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

test('a render that fails leaves no old video behind', async () => {
  const script = json('script.json');
  const broken = structuredClone(script);
  broken.scenes[0].narration = 'x'.repeat(400);
  save('script.json', broken);
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'silent' }), /does not fit/);
  for (const file of ['video.mp4', 'textBoxes.json', 'sheet.jpg']) assert.ok(!existsSync(join(item, 'out', file)), file);
  assert.ok(!existsSync(join(item, 'qa-input')));
  save('script.json', script);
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
