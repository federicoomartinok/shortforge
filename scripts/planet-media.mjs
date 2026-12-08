#!/usr/bin/env node
// Makes the demo media in assets/demo/ from the fictional demo channel: renders
// work/glass-rain in a temporary copy, keeps the video and cuts a GIF of the
// first seconds. Needs FFmpeg. Plays nothing.
//
//   npm run demo:planet                  silent voice, no extra packages
//   npm run demo:planet -- --tts kokoro  voiced, after:
//     npm install --prefix node_modules/.cache/voice kokoro-js
import { copyFileSync, cpSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { ffmpeg } from '../engine/ffmpeg.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const at = process.argv.indexOf('--tts');
const tts = at === -1 ? 'silent' : process.argv[at + 1];

// Under the folder where an optional voice package is installed, so it resolves.
const copy = join(root, 'node_modules', '.cache', 'voice', 'planet-demo');
rmSync(copy, { recursive: true, force: true });
cpSync(join(root, 'examples', 'demo-channel'), copy, { recursive: true, filter: (path) => !/[\/](out|qa-input)$/.test(path) });
const { mp4, sheet } = await renderItem(copy, 'glass-rain', { tts });
const { errors } = checkWork(copy);
if (errors.length) throw new Error(errors.join('\n'));

const assets = join(root, 'assets', 'demo');
mkdirSync(assets, { recursive: true });
copyFileSync(mp4, join(assets, 'planet-short.mp4'));
// Six seconds: the dive, the hook and the first counter. A light denoise and
// no dithering keep the moving starfield from bloating the file.
ffmpeg([
  '-y', '-t', '6', '-i', mp4,
  '-vf', 'fps=12,scale=480:-1:flags=lanczos,gblur=sigma=0.6,hqdn3d=6:5:6:5,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
  '-loop', '0', join(assets, 'planet-short.gif'),
]);
for (const name of ['planet-short.mp4', 'planet-short.gif']) {
  console.log(`wrote assets/demo/${name} (${statSync(join(assets, name)).size} bytes)`);
}
console.log(`contact sheet: ${sheet}`);
