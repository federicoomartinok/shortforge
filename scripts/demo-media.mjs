#!/usr/bin/env node
// Makes assets/demo/venus-day.gif from the fictional demo channel: renders it
// with the silent voice, then converts the video. Needs FFmpeg. Plays nothing.
//
//   npm run demo:gif
import { mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderItem } from '../cli/lib/render.mjs';
import { ffmpegPipe } from '../engine/ffmpeg.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { mp4 } = await renderItem(`${root}examples/demo-channel`, 'venus-day', { tts: 'silent' });
mkdirSync(`${root}assets/demo`, { recursive: true });
const gif = `${root}assets/demo/venus-day.gif`;
const encoder = ffmpegPipe([
  '-y', '-i', mp4,
  '-vf', 'fps=8,scale=270:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none',
  '-loop', '0', gif,
]);
encoder.stdin.end();
await encoder.done;
console.log(`wrote assets/demo/venus-day.gif (${statSync(gif).size} bytes)`);
