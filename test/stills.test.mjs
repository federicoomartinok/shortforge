// The cover and the sheet cut out of a finished video have the video's own colors.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpeg, HEIGHT, WIDTH } from '../cli/lib/engine.mjs';
import { cutStills } from '../cli/lib/stills.mjs';

// Dark tones, where a wrong curve shows most, then a middle one and a light one.
const COLORS = ['1c4a38', '101010', '2a1420', '0c1c3c', '808080', 'e0ac69'];
const BAND = HEIGHT / COLORS.length;
// What JPEG may move a flat color. Luma and both chromas are each rounded to a
// level (0.5) and to a step of at most 4/8 of a level at quality 88 (0.25), and
// blue takes 1 of luma and 1.772 of chroma: 0.75 x 2.772 = 2.1. Rounding the
// result adds 0.5: 2.6, so 2 whole levels at most.
const TOLERANCE = 2;
const FRAMES = 60;
const CHANGE = 30; // from this frame on, the colors are in the opposite order

const dir = mkdtempSync(join(tmpdir(), 'sf-stills-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const video = join(dir, 'video.mp4');

before(() => {
  const bands = [COLORS, [...COLORS].reverse()].map((colors, part) => {
    const inputs = colors.map((color, i) => `color=0x${color}:s=${WIDTH}x${BAND}:r=30:d=${CHANGE / 30},format=rgb24[p${part}c${i}]`);
    return `${inputs.join(';')};${colors.map((_, i) => `[p${part}c${i}]`).join('')}vstack=${colors.length}[p${part}]`;
  });
  ffmpeg(['-y', '-f', 'lavfi', '-i',
    `${bands.join(';')};[p0][p1]concat=n=2,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', video]);
});

/** The middle of each band of a frame of the video, read as BT.709 with no image file in between. */
function videoColors(frame) {
  const raw = join(dir, `${frame}.rgb`);
  ffmpeg(['-y', '-i', video, '-vf', `select='eq(n,${frame})',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24`,
    '-frames:v', '1', '-f', 'rawvideo', raw]);
  const pixels = readFileSync(raw);
  return COLORS.map((_, i) => {
    const at = ((i + 0.5) * BAND * WIDTH + WIDTH / 2) * 3;
    return [...pixels.subarray(at, at + 3)];
  });
}

/** The same places in a JPEG, where the frame starts at x, y and is "width" wide. */
async function stillColors(file, x = 0, y = 0, width = WIDTH) {
  const image = await loadImage(readFileSync(file));
  const ctx = createCanvas(image.width, image.height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  return COLORS.map((_, i) => {
    const down = Math.round(y + (i + 0.5) * BAND * (width / WIDTH));
    // A quarter across: the line down the middle of a frame of the sheet is not the video.
    return [...ctx.getImageData(x + width / 4, down, 1, 1).data].slice(0, 3);
  });
}

const difference = (a, b) => Math.max(...a.flatMap((color, i) => color.map((level, c) => Math.abs(level - b[i][c]))));
const same = (seen, frame, what) => assert.ok(difference(seen, frame) <= TOLERANCE,
  `${what} is ${seen.join(' | ')} and the video is ${frame.join(' | ')}`);

async function cut(name, scenes, fps) {
  const [sheet, cover] = ['sheet', 'cover'].map((kind) => join(dir, `${name}-${kind}.jpg`));
  // No margins, so the sheet shades nothing and its colors are the video's.
  await cutStills(video, { scenes, fps, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, sheet, cover });
  return { sheet, cover };
}

let stills;
before(async () => {
  stills = await cut('color', [{ start: 0, end: FRAMES, captions: [{ start: 0, end: 20 }] }], 30);
});

test('the cover has the colors of its frame of the video, dark ones too', async () => {
  same(await stillColors(stills.cover), videoColors(40), 'the cover');
});

test('every frame in the sheet has the colors of the video, dark ones too', async () => {
  // The first frame, the middle of the caption, and the middle of the rest.
  for (const [i, frame] of [0, 10, 40].entries()) {
    same(await stillColors(stills.sheet, 16 + i * 376, 16, 360), videoColors(frame), `frame ${frame} in the sheet`);
  }
});

test('the cover is chosen with the frame rate of the video', async () => {
  // Frame 9 has no caption. At 30 a second the title is in by then; at 60 it is not, and its last frame, 44, is the cover.
  const scenes = [{ start: 0, end: FRAMES, titleEnd: 45, captions: [{ start: 10, end: FRAMES }] }];
  assert.ok(difference(videoColors(9), videoColors(44)) > 100, 'the two frames can be told apart');
  same(await stillColors((await cut('at30', scenes, 30)).cover), videoColors(9), 'the cover at 30');
  same(await stillColors((await cut('at60', scenes, 60)).cover), videoColors(44), 'the cover at 60');
});
