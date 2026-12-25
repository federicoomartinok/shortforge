// The sheet of a long video has a frame per caption: far more than FFmpeg takes in one flat sum.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { cutStills } from '../cli/lib/stills.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sf-long-sheet-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('the sheet and the cover are cut out of a video with hundreds of captions', async () => {
  const video = join(dir, 'video.mp4');
  // Red, and blue from frame 300 on, so a frame of the sheet tells which one it is.
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30:d=10', '-f', 'lavfi', '-i', 'color=blue:s=1080x1920:r=30:d=4',
    '-filter_complex', 'concat=n=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
  const captions = Array.from({ length: 200 }, (_, i) => ({ start: 2 * i + 2, end: 2 * i + 4 }));
  const [sheet, cover] = [join(dir, 'sheet.jpg'), join(dir, 'cover.jpg')];
  await cutStills(video, { scenes: [{ start: 0, end: 420, captions }], fps: 30, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, sheet, cover });
  const image = await loadImage(readFileSync(sheet));
  const ctx = createCanvas(image.width, image.height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  // Frame i of the sheet, four to a row: its red and blue, away from any mark.
  const at = (i) => [...ctx.getImageData(16 + (i % 4) * 376 + 90, 16 + Math.floor(i / 4) * 696 + 320, 1, 1).data].slice(0, 3);
  // The first frame and one per caption, the middle of each: 3, 5, ... 401.
  const red = ([r, , b]) => r > 180 && b < 80;
  const blue = ([r, , b]) => b > 180 && r < 80;
  assert.ok(red(at(0)) && red(at(149)), `${at(149)}`);
  assert.ok(blue(at(150)) && blue(at(200)), `${at(150)} and ${at(200)}`);
  assert.ok((await loadImage(readFileSync(cover))).width === 1080);
});
