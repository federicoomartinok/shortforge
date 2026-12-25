// The contact sheet and the cover, cut out of a finished video. They have the
// sizes and the marks of the ones the built-in engine draws (engine/draw.mjs).
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpeg, HEIGHT, safeRect, WIDTH } from './engine.mjs';

const middle = ({ start, end }) => Math.floor((start + end) / 2);

/** The frames shown: the first one, then one per caption and one for each stretch with none. */
export const sheetFrames = (scenes, fps = 30) => [0, ...scenes.flatMap((s) => {
  // Half a second or more with no caption is where a title or a number is on its own.
  const alone = [...s.captions, { start: s.end }].map((c, i) => ({ start: s.captions[i - 1]?.end ?? s.start, end: c.start }))
    .filter(({ start, end }) => !s.captions.length || end - start >= fps / 2);
  return [...s.captions, ...alone].map(middle).sort((a, b) => a - b);
})];

const ENTRANCE = 0.3; // seconds a title takes to come in, in shorts-engine

/**
 * With a title that leaves, the last frame it has to itself, whole and still, or
 * its last one if a caption is always there. Otherwise late in the first scene, in
 * the pause after its last caption has gone, or its last frame if that one stays to the end.
 */
export function coverFrame([{ start, end, captions, titleEnd }], fps = 30) {
  if (!titleEnd) return Math.min(middle({ start: captions.at(-1)?.end ?? start, end }), end - 1);
  for (let frame = titleEnd - 1; frame >= start + ENTRANCE * fps; frame -= 1) {
    if (!captions.some((c) => c.start <= frame && frame < c.end)) return frame;
  }
  return titleEnd - 1;
}

// One frame at a time: a long video has hundreds, too many to hold open at full size.
async function sheetOf(frames, open, fps, safe) {
  const [w, h, gap, label, columns] = [360, 640, 16, 40, Math.min(4, frames.length)];
  const rows = Math.ceil(frames.length / columns);
  const sheet = createCanvas(columns * (w + gap) + gap, rows * (h + label + gap) + gap);
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#777777';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (const [i, frame] of frames.entries()) {
    const x = gap + (i % columns) * (w + gap);
    const y = gap + Math.floor(i / columns) * (h + label + gap);
    ctx.drawImage(await open(frame), x, y, w, h);
    const s = w / WIDTH;
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = 'rgba(0,255,160,0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + safe.x * s, y + safe.y * s, safe.width * s, safe.height * s);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 24px "ShortForge Inter"';
    ctx.textBaseline = 'top';
    ctx.fillText(`${i + 1} · ${(frame / fps).toFixed(1)}s`, x, y + h + 8);
  }
  return sheet;
}

// FFmpeg 9.1 reads a sum of 100 terms in a row and fails with 101, which a video of a minute or two
// reaches. Added two by two, it goes only as deep as the logarithm of the frames.
const sum = (terms) => (terms.length < 2 ? terms.join('')
  : `(${sum(terms.slice(0, terms.length >> 1))}+${sum(terms.slice(terms.length >> 1))})`);

/** "scenes" says where each scene and caption starts and ends, in frames. */
export async function cutStills(video, { scenes, fps, safeArea, sheet, cover }) {
  const shown = sheetFrames(scenes, fps);
  const covered = coverFrame(scenes, fps);
  const wanted = [...new Set([...shown, covered])].sort((a, b) => a - b);
  const folder = mkdtempSync(join(tmpdir(), 'sf-stills-'));
  try {
    // A PNG marked with the video's BT.709 curve is converted when canvas opens it, and
    // comes out darker than the video. With no mark its levels are used as they are.
    ffmpeg(['-i', video, '-map', '0:v:0', '-vf',
      `select='${sum(wanted.map((n) => `eq(n,${n})`))}',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24,`
        + 'setparams=color_primaries=unknown:color_trc=unknown',
      '-fps_mode', 'passthrough', join(folder, '%d.png')]);
    const open = (frame) => loadImage(readFileSync(join(folder, `${wanted.indexOf(frame) + 1}.png`)));
    writeFileSync(sheet, await (await sheetOf(shown, open, fps, safeRect(safeArea))).encode('jpeg', 88));
    const full = createCanvas(WIDTH, HEIGHT);
    full.getContext('2d').drawImage(await open(covered), 0, 0);
    writeFileSync(cover, await full.encode('jpeg', 92));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
