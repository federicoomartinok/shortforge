// One short video made for real with shorts-engine, from "render" to "approve":
// a card, a picture, a recorded voice and captions.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { passBlindQa } from './fixtures/blind-qa.mjs';
import { recording } from './fixtures/tone-voice.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-shorts-render-'));
after(() => rmSync(root, { recursive: true, force: true }));
const item = join(root, 'work', 'leaf');
const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
const read = (name) => JSON.parse(readFileSync(join(item, name), 'utf8'));

const scenes = [
  { id: 's1', narration: 'Seeds sleep until spring.', onScreen: 'Seeds sleep', visual: 'A card.' },
  { id: 's2', narration: 'Then the first leaf opens.', onScreen: 'Then the first leaf', visual: 'A leaf.' },
];

test('a short goes from render to approve with shorts-engine', async () => {
  mkdirSync(join(item, 'assets'), { recursive: true });
  save('state.json', { id: 'leaf', step: 'scripted', owner: null, blocked: null, updatedAt: '2026-01-15T12:00:00Z', evidence: { step: 'scripted', kind: 'check', ref: 'none' } });
  save('research.json', { id: 'leaf', facts: [{ id: 'f1', claim: 'c', status: 'unverified' }] });
  save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes });
  const art = createCanvas(1080, 1920);
  const ctx = art.getContext('2d');
  ctx.fillStyle = '#0b3d2e';
  ctx.fillRect(0, 0, 1080, 1920);
  ctx.fillStyle = '#c8102e';
  ctx.fillRect(340, 760, 400, 400);
  writeFileSync(join(item, 'assets', 'leaf.png'), art.toBuffer('image/png'));
  writeFileSync(join(item, 'assets', 'leaf.png.license.json'), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  const layers = [
    [{ type: 'background' }, { type: 'text' }, { type: 'caption' }],
    [{ type: 'image', asset: 'work/leaf/assets/leaf.png' }, { type: 'text' }, { type: 'caption' }],
  ];
  save('render-plan.json', { id: 'leaf', width: 1080, height: 1920, fps: 24, voice: { provider: 'silent' }, scenes: scenes.map((s, i) => ({ scene: s.id, seconds: 1, layers: layers[i] })) });
  const voice = join(root, 'voice.wav');
  recording(voice, scenes);

  const made = await renderItem(root, 'leaf', { engine: 'shorts-engine', audio: voice });
  for (const file of Object.values(made)) assert.ok(existsSync(file), file);
  assert.deepEqual(readdirSync(join(item, 'out')).sort(), ['audio', 'composition.json', 'cover.jpg', 'engine-report.json', 'render-log.json', 'sheet.jpg', 'sheet.json', 'video.mp4']);
  // The stages as the real engine announces them. A recording needs no voice stage.
  const log = read('out/render-log.json');
  assert.deepEqual(log.stages.map((s) => [s.stage, s.status]), ['pictures', 'check', 'render', 'verify', 'stills', 'measure'].map((stage) => [stage, 'done']));
  // In tenths, a short stage can be 0. These two start FFmpeg and draw a video, and all of them fit in the total.
  const seconds = Object.fromEntries(log.stages.map((s) => [s.stage, s.seconds]));
  assert.ok(seconds.check > 0 && seconds.render > 0 && log.stages.every((s) => s.seconds >= 0), JSON.stringify(seconds));
  assert.ok(log.stages.reduce((sum, s) => sum + s.seconds, 0) <= log.seconds + 0.05 * (log.stages.length + 1) + 1e-9);
  assert.equal(log.videoSha256, sha256(readFileSync(made.mp4)));
  const plan = read('render-plan.json');
  assert.equal(plan.engine, 'shorts-engine');
  assert.equal(plan.recordingSha256, sha256(readFileSync(voice)));
  assert.deepEqual(plan.scenes.map((s) => s.layers), layers);
  assert.equal(read('out/engine-report.json').videoSha256, sha256(readFileSync(join(item, 'out', 'video.mp4'))));
  assert.deepEqual(checkWork(root, { id: 'leaf' }).errors, []);

  // The stills are frames of the video, at the sizes the built-in engine uses.
  const cover = await loadImage(readFileSync(made.cover));
  assert.deepEqual([cover.width, cover.height], [1080, 1920]);
  const sheet = await loadImage(readFileSync(made.sheet));
  assert.deepEqual([sheet.width % 376, (sheet.height - 16) % 696], [16, 0]);
  const look = createCanvas(sheet.width, sheet.height).getContext('2d');
  look.drawImage(sheet, 0, 0);
  // The last frame shown is the picture: its red square, in its own color.
  const columns = (sheet.width - 16) / 376;
  const count = [...Array(columns * ((sheet.height - 16) / 696)).keys()].filter((i) => {
    const [x, y] = [16 + (i % columns) * 376 + 180, 16 + Math.floor(i / columns) * 696 + 320];
    const [r, g, b] = look.getImageData(x, y, 1, 1).data;
    return Math.abs(r - 0xc8) < 14 && Math.abs(g - 0x10) < 14 && Math.abs(b - 0x2e) < 14;
  }).length;
  assert.ok(count >= 2, `${count} frames of the sheet show the picture`);

  const input = prepareQa(root, 'leaf');
  const { sheetPages } = JSON.parse(readFileSync(join(input, 'video.json'), 'utf8'));
  assert.deepEqual(readdirSync(input).sort(), ['cover.jpg', ...sheetPages.map((page) => page.file), 'video.json']);
  assert.equal(JSON.parse(readFileSync(join(input, 'video.json'), 'utf8')).language, 'en');
  assert.throws(() => approve(root, 'leaf', { by: 'owner', platforms: ['youtube'] }), /no blind review yet/);
  passBlindQa(root, 'leaf');
  assert.ok(existsSync(approve(root, 'leaf', { by: 'owner', platforms: ['youtube'] })));

  // The plan remembers the engine: without the recording it is still a video of it.
  await assert.rejects(renderItem(root, 'leaf', { tts: 'silent' }), /shorts-engine needs a real voice/);
});
