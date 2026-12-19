// The MP4 keeps the colors the engine drew: converted with BT.709, which is how
// an HD player reads it, and marked as such in the file.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpeg } from '../engine/ffmpeg.mjs';
import { render } from '../engine/index.mjs';

// What an image layer covers with these margins: see drawFrame.
const SAFE = { top: 0, right: 0, bottom: 0, left: 0 };
// A square picture: the frame's width but for the margin, centered.
const BOX = { size: 1032, x: 24, y: 960 - 516 };
const CARD = 864;
const PATCHES = [
  [255, 0, 0], [0, 255, 0], [0, 0, 255],
  [0, 255, 255], [255, 0, 255], [255, 255, 0],
  [224, 172, 105], [128, 128, 128], [255, 255, 255],
];
// The frame behind the image, a saturated color of its own.
const BACKGROUND = [255, 0, 128];
const TOLERANCE = 4;

const dir = mkdtempSync(join(tmpdir(), 'sf-color-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** Renders one second with a 3x3 card of patches and returns a frame read as BT.709. */
async function frameOf(format) {
  const work = join(dir, format);
  mkdirSync(join(work, 'assets'), { recursive: true });
  const card = createCanvas(CARD, CARD);
  const ctx = card.getContext('2d');
  PATCHES.forEach((color, i) => {
    ctx.fillStyle = `rgb(${color})`;
    ctx.fillRect((i % 3) * 288, Math.floor(i / 3) * 288, 288, 288);
  });
  const asset = `assets/card.${format}`;
  writeFileSync(join(work, asset), await card.encode(format, ...(format === 'png' ? [] : [100])));
  writeFileSync(join(work, `${asset}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  const plan = {
    id: 'color', width: 1080, height: 1920, fps: 30, voice: { provider: 'silent' },
    scenes: [{ scene: 's1', seconds: 1, layers: [{ type: 'background', color: `rgb(${BACKGROUND})` }, { type: 'image', asset }] }],
  };
  const script = { id: 'color', language: 'en', scenes: [{ id: 's1', narration: 'Color card.' }] };
  const { mp4 } = await render(plan, { script, safeArea: SAFE, projectDir: work, workDir: work });
  const raw = join(work, 'frame.rgb');
  ffmpeg(['-y', '-i', mp4, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgb24', '-f', 'rawvideo', raw]);
  return { mp4, pixels: readFileSync(raw) };
}

const pixel = (pixels, x, y) => [...pixels.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3)];
const close = (seen, drawn, what) => assert.ok(
  seen.every((level, i) => Math.abs(level - drawn[i]) <= TOLERANCE),
  `${what} ${drawn} is seen as ${seen}`,
);

let png;
let jpeg;
before(async () => {
  png = await frameOf('png');
  jpeg = await frameOf('jpeg');
});

for (const [name, frame] of [['PNG', () => png], ['JPEG photo', () => jpeg]]) {
  test(`${name}: every color is within ${TOLERANCE} levels of what was drawn, read as BT.709`, () => {
    const wrong = [];
    const points = [
      ...PATCHES.map((color, i) => [color, BOX.x + (i % 3) * 344 + 172, BOX.y + Math.floor(i / 3) * 344 + 172]),
      [BACKGROUND, 540, 300],
    ];
    for (const [drawn, x, y] of points) {
      try {
        close(pixel(frame().pixels, x, y), drawn, name);
      } catch (error) {
        wrong.push(error.message);
      }
    }
    assert.deepEqual(wrong, []);
  });
}

test('the MP4 carries the four color marks: limited range, BT.709 matrix, primaries and transfer', () => {
  // FFmpeg names matrix, primaries and transfer once when the three are the same.
  const log = ffmpeg(['-i', png.mp4, '-frames:v', '1', '-f', 'null', '-']);
  const stream = log.slice(0, log.indexOf('Output #0')).match(/Video: .*/)[0];
  assert.match(stream, /yuv420p\(tv, bt709[,)]/, stream);
});
