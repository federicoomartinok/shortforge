// Reference render engine. The stable interface is:
//
//   render(plan, context) -> { mp4, sheet, cover, textBoxes }   (file paths)
//
//   context = { script, safeArea, projectDir, workDir, lufs }
//
// The plan owns timing and layers; the script owns every word shown.
// timeline() is exported for the engine's own tests.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { mix } from './audio.mjs';
import { captionParts, captionTimes } from './captions.mjs';
import { contactSheet, drawFrame, HEIGHT, layout, safeRect, WIDTH, writeSheet } from './draw.mjs';
import { aacHelp, ffmpegPipe } from './ffmpeg.mjs';
import { fingerprint } from './fingerprint.mjs';

// HD players read BT.709, and FFmpeg converts with BT.601 unless told otherwise.
// The marks go on the frames: the -color_* options alone leave libx264 with the
// primaries and the transfer unmarked.
const TO_BT709 = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,'
  + 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';

/**
 * The audio arguments of render, chosen by what the installed FFmpeg knows.
 * Where it has "-aac_rc" (9.1), the default coder at a constant bitrate can loop
 * forever when sound starts after a silence, and the average bitrate mode did not
 * (https://code.ffmpeg.org/FFmpeg/FFmpeg/issues/25580). Older FFmpeg refuses the
 * option and gets its default coder. "-aac_coder fast" is not used: it clips
 * loud low voices.
 */
export function audioEncoding(help = aacHelp()) {
  const rate = /^\s*-aac_rc\s/m.test(help) ? ['-aac_rc', 'abr'] : [];
  return ['-c:a', 'aac', ...rate, '-b:a', '192k'];
}

/** Where a path really is, through any linked folder. One that is not there yet counts from its nearest folder. */
function real(path) {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), path.slice(parent.length));
  }
}

/** Resolves a project-relative path and refuses to leave the project, also through a link. */
export function inside(root, path) {
  const full = resolve(root, path);
  if (!full.startsWith(resolve(root) + sep)) throw new Error(`path leaves the project: ${path}`);
  if (!real(full).startsWith(real(resolve(root)) + sep)) throw new Error(`path leaves the project: ${path} goes through a link to another folder`);
  return full;
}

export async function timeline(plan, { script, safeArea, projectDir, workDir }) {
  const safe = safeRect(safeArea);
  const measure = createCanvas(8, 8).getContext('2d');
  const scenes = new Map(script.scenes.map((s) => [s.id, s]));
  let start = 0;
  const result = [];
  for (const planned of plan.scenes) {
    const scene = scenes.get(planned.scene);
    if (!scene) throw new Error(`render-plan names unknown scene "${planned.scene}"`);
    const layer = (type) => planned.layers.find((l) => l.type === type);
    const asset = layer('image')?.asset;
    let image;
    if (asset) {
      const file = inside(projectDir, asset);
      if (!existsSync(`${file}.license.json`)) throw new Error(`no license file for ${asset} (expected ${asset}.license.json)`);
      image = await loadImage(readFileSync(file));
    }
    const end = start + planned.seconds;
    // Space and picture scenes center on the frame, as far as the safe area
    // (wider on the right) allows, so text lines up with what is behind it.
    const space = ['stars', 'nebula', 'planet', 'orbit', 'logo'].some(layer);
    const center = (b) => (space || image ? { ...b, x: Math.max(safe.x, Math.min(Math.round((WIDTH - b.width) / 2), safe.x + safe.width - b.width)) } : b);
    // The safe area is wider on one side. A picture is centered on the frame, so
    // its texts first try the widest width that can be centered with it.
    const half = WIDTH / 2 - Math.max(safe.x, WIDTH - safe.x - safe.width);
    const fit = (words, kind, area, options) => {
      if (image) {
        try {
          return layout(measure, words, kind, { ...area, x: WIDTH / 2 - half, width: 2 * half }, options);
        } catch {
          // Too long for that width: the whole safe area, a little off center.
        }
      }
      return layout(measure, words, kind, area, options);
    };
    const text = layer('text');
    // `animate` fades an element in; `delay` staggers the entrances.
    const entrance = (l) => ({ fade: l?.animate === 'fade' ? 0.7 : 0, delay: l?.delay ?? 0 });
    const title = text && scene.onScreen ? [{
      ...fit(scene.onScreen, 'text', safe, { max: text.size }), color: text.color, rule: text.rule, ...entrance(text), start, end,
    }] : [];
    const extra = (kind) => (layer(kind) && scene[kind] ? [{ ...fit(scene[kind], kind, safe), ...entrance(layer(kind)), start, end }] : []);
    // A label sits right above the figure.
    const label = extra('label').map((b) => ({ ...b, y: Math.max(safe.y, (title[0]?.y ?? safe.y + 200) - b.height - 4) }));
    const note = extra('note');
    // Captions move up to leave the footnote its line.
    const above = note.length ? { ...safe, height: safe.height - note[0].height } : safe;
    const caption = layer('caption');
    // A plain caption is one line of text with no plate behind it.
    const plain = caption?.plate === false;
    const parts = caption ? captionParts(scene.narration, caption) : [];
    const { starts } = captionTimes(parts, planned.seconds, planned.pauses);
    const captions = parts.map((part, i) => ({
      ...fit(part, 'caption', above, { max: caption.size, look: plain ? 'line' : 'caption' }),
      fade: entrance(caption).fade / 2,
      delay: i ? 0 : entrance(caption).delay,
      start: start + starts[i],
      end: i + 1 < parts.length ? start + starts[i + 1] : end,
    }));
    result.push({
      id: planned.scene,
      seconds: planned.seconds,
      start,
      end,
      color: layer('background')?.color,
      layers: planned.layers,
      image,
      blocks: [...label, ...title, ...captions, ...note].map((b) => ({
        ...center(b),
        // A plain caption asked for no plate: it stays a clean line over a picture too.
        plate: Boolean(image) && !(plain && b.kind === 'caption'),
      })),
      audioFile: planned.audio ? inside(workDir, planned.audio) : null,
    });
    start = end;
  }
  return { scenes: result, total: start, safe };
}

export async function render(plan, context) {
  const outDir = join(context.workDir, 'out');
  const tmp = join(outDir, '.tmp');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const { scenes, total, safe } = await timeline(plan, context);

  const frames = Math.round(total * plan.fps);
  const audio = join(tmp, 'mix.wav');
  const track = plan.track ? inside(context.workDir, plan.track) : null;
  mix(scenes, audio, { track, frames, fps: plan.fps, lufs: context.lufs });

  const sceneAt = (time) => scenes.find((s) => time < s.end) ?? scenes.at(-1);
  const shotAt = (time) => {
    const scene = sceneAt(time);
    return {
      color: scene.color,
      layers: scene.layers,
      local: time - scene.start,
      image: scene.image,
      blocks: scene.blocks.filter((b) => time >= b.start - 1e-6 && time < b.end - 1e-6),
      time,
      total,
      safe,
    };
  };

  const video = join(tmp, 'video.mp4');
  const encoder = ffmpegPipe([
    '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${WIDTH}x${HEIGHT}`, '-r', String(plan.fps), '-i', 'pipe:0',
    '-i', audio, '-vf', TO_BT709, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
    ...audioEncoding(), '-movflags', '+faststart', video,
  ], { frames, ...context.encoder });
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  try {
    for (let frame = 0; frame < frames && encoder.stdin.writable; frame += 1) {
      drawFrame(ctx, shotAt(frame / plan.fps));
      // data() is a view of the canvas memory, so copy before the next frame.
      if (!encoder.write(Buffer.from(canvas.data()))) {
        await Promise.race([once(encoder.stdin, 'drain'), encoder.done]);
      }
    }
    encoder.stdin.end();
    await encoder.done;
  } catch (error) {
    // FFmpeg has to be gone before its half-written mp4 is removed.
    encoder.stdin.destroy();
    await encoder.done.catch(() => {});
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }

  // One thumbnail for the first frame, then one per caption.
  const moments = [0, ...scenes.flatMap((s) => {
    const captions = s.blocks.filter((b) => b.kind === 'caption');
    return captions.length ? captions.map((b) => (b.start + b.end) / 2) : [(s.start + s.end) / 2];
  })];
  writeSheet(join(tmp, 'sheet.jpg'), await contactSheet(moments.map(shotAt), safe).encode('jpeg', 88), moments.length);
  // Late in the first scene, once its entrances have settled.
  const first = shotAt(scenes[0].seconds * 0.8);
  drawFrame(ctx, { ...first, blocks: first.blocks.filter((b) => b.kind !== 'caption') });
  writeFileSync(join(tmp, 'cover.jpg'), await canvas.encode('jpeg', 92));

  const round = (n) => Math.round(n * 1000) / 1000;
  writeFileSync(join(tmp, 'textBoxes.json'), `${JSON.stringify({
    id: plan.id,
    sourceSha256: fingerprint(plan, context.script, context.projectDir),
    videoSha256: createHash('sha256').update(readFileSync(video)).digest('hex'),
    width: WIDTH,
    height: HEIGHT,
    boxes: scenes.flatMap((s) => s.blocks.map((b) => ({
      scene: s.id, kind: b.kind, size: b.size, text: b.text, x: b.x, y: b.y, width: b.width, height: b.height,
      start: round(b.start), end: round(b.end),
    }))),
  }, null, 2)}\n`);

  const files = { mp4: 'video.mp4', sheet: 'sheet.jpg', cover: 'cover.jpg', textBoxes: 'textBoxes.json' };
  const result = {};
  for (const [key, name] of Object.entries(files)) {
    renameSync(join(tmp, name), join(outDir, name));
    result[key] = join(outDir, name);
  }
  renameSync(join(tmp, 'sheet.json'), join(outDir, 'sheet.json'));
  rmSync(tmp, { recursive: true, force: true });
  return result;
}
