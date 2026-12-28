#!/usr/bin/env node
// Draws the media of the shorts-engine example, examples/demo-channel/work/tall-tree:
// two pictures, a clip and a piece of music. All of it is made here, from shapes and
// tones, so the repository keeps no media and no one else's work. Needs FFmpeg. Plays nothing.
//
//   npm run demo:shorts                      draws it and renders the example
//   node scripts/tall-tree-media.mjs [dir]   only draws it, in that copy of the demo channel
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { ffmpeg, writeWav } from '../cli/lib/engine.mjs';
import { FONT_FILE } from '../engine/glyphs.mjs';

const [WIDTH, HEIGHT] = [1080, 1920];
// The font in the repository, so the names look the same on every computer.
GlobalFonts.registerFromPath(fileURLToPath(FONT_FILE), 'Tall Tree Inter');

/** The same numbers every time, so the pictures never change. */
function dice(seed) {
  let state = seed;
  return (from = 0, to = 1) => {
    state = (state * 16807) % 2147483647;
    return from + (state / 2147483647) * (to - from);
  };
}

function fade(ctx, y0, y1, ...stops) {
  const made = ctx.createLinearGradient(0, y0, 0, y1);
  stops.forEach((color, i) => made.addColorStop(i / (stops.length - 1), color));
  return made;
}

function glow(ctx, x, y, radius, color, strength = 1) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, `rgba(${color},${strength})`);
  light.addColorStop(1, `rgba(${color},0)`);
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

const page = (width = WIDTH, height = HEIGHT) => {
  const canvas = createCanvas(width, height);
  return [canvas, canvas.getContext('2d')];
};

/** A coast redwood: a straight trunk with long furrows, and short branches above its "bare" part. */
function redwood(ctx, { x, base, height, width, bark, leaf, seed, bare = 0.38 }) {
  const roll = dice(seed);
  const top = base - height;
  const half = (y) => (width / 2) * (0.12 + 0.88 * ((y - top) / height) ** 0.7);
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(x, top);
    for (let y = top; y <= base; y += height / 40) ctx.lineTo(x + half(y), y);
    ctx.lineTo(x + width * 0.72, base + width * 0.12);
    ctx.lineTo(x - width * 0.72, base + width * 0.12);
    for (let y = base; y >= top; y -= height / 40) ctx.lineTo(x - half(y), y);
    ctx.closePath();
  };
  const round = ctx.createLinearGradient(x - width / 2, 0, x + width / 2, 0);
  bark.forEach((color, i) => round.addColorStop(i / (bark.length - 1), color));
  outline();
  ctx.fillStyle = round;
  ctx.fill();
  ctx.save();
  outline();
  ctx.clip();
  ctx.lineCap = 'round';
  for (let i = 0; i < width * 0.55; i += 1) {
    const [side, start, length] = [roll(-1, 1), roll(top, base), roll(0.05, 0.22) * height];
    ctx.strokeStyle = roll() < 0.6 ? `rgba(30,10,6,${roll(0.15, 0.45)})` : `rgba(255,190,140,${roll(0.05, 0.2)})`;
    ctx.lineWidth = roll(0.004, 0.02) * width;
    ctx.beginPath();
    ctx.moveTo(x + side * half(start), start);
    ctx.quadraticCurveTo(x + side * half(start) + roll(-0.05, 0.05) * width, start + length / 2, x + side * half(start + length), start + length);
    ctx.stroke();
  }
  ctx.restore();
  // Branches, from the lowest to the top, each a droop of small strokes.
  const crown = base - height * bare;
  for (let y = crown; y > top - 4; y -= height / 95) {
    const share = (crown - y) / (crown - top);
    const reach = height * 0.115 * (1 - share) ** 0.75 * roll(0.65, 1.1) + height * 0.012;
    for (const side of [-1, 1]) {
      const drop = reach * roll(0.15, 0.4);
      ctx.fillStyle = leaf[Math.floor(roll(0, leaf.length))];
      ctx.beginPath();
      ctx.moveTo(x, y - height * 0.012);
      ctx.quadraticCurveTo(x + side * reach * 0.6, y - height * 0.006, x + side * reach, y + drop);
      for (let k = 1; k <= 5; k += 1) ctx.lineTo(x + side * reach * (1 - k / 6), y + drop * (1 - k / 7) + (k % 2 ? 0.022 : 0.006) * height);
      ctx.lineTo(x, y + height * 0.012);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function mist(ctx, y, depth, color, strength) {
  ctx.fillStyle = fade(ctx, y - depth, y + depth, `rgba(${color},0)`, `rgba(${color},${strength})`, `rgba(${color},0)`);
  ctx.fillRect(0, y - depth, ctx.canvas.width, depth * 2);
}

const GREENS = ['#1c3b2c', '#234a35', '#2b573c', '#17332a'];
const BARK = ['#3a1a12', '#8f4a30', '#b86a45', '#7a3b27', '#2c130e'];

/** Two seeds on a piece of wood, under a warm light, each with its name: the redwood's, with its two wings, above the tomato's. */
function seeds() {
  const [canvas, ctx] = page();
  const roll = dice(11);
  ctx.fillStyle = fade(ctx, 0, HEIGHT, '#2a1c17', '#5b3a28', '#744a31', '#3b241a');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  for (let i = 0; i < 260; i += 1) {
    const [y, bend] = [roll(0, HEIGHT), roll(-26, 26)];
    ctx.strokeStyle = roll() < 0.55 ? `rgba(24,12,8,${roll(0.08, 0.3)})` : `rgba(255,196,140,${roll(0.03, 0.1)})`;
    ctx.lineWidth = roll(1, 6);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(360, y + bend, 720, y - bend, WIDTH, y + bend / 2);
    ctx.stroke();
  }
  glow(ctx, 520, 860, 900, '255,205,150', 0.42);
  const seed = (x, y, draw) => {
    ctx.save();
    ctx.translate(x + 16, y + 26);
    ctx.scale(0.8, 0.8);
    ctx.filter = 'blur(16px)';
    ctx.fillStyle = 'rgba(14,6,3,0.7)';
    draw(true);
    ctx.restore();
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(0.8, 0.8);
    draw(false);
    ctx.restore();
  };
  const blob = (points) => {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 6) ctx.bezierCurveTo(...points.slice(i, i + 6));
    ctx.closePath();
    ctx.fill();
  };
  // Redwood: a slim dark grain between two papery wings.
  seed(545, 520, (shadow) => {
    ctx.rotate(-0.28);
    if (!shadow) ctx.fillStyle = fade(ctx, -170, 170, '#d99a5c', '#b87440', '#8d5230');
    blob([0, -170, 150, -165, 165, 60, 30, 172, 10, 178, -10, 178, -30, 172, -165, 60, -150, -165, 0, -170]);
    if (shadow) return;
    for (let i = -9; i <= 9; i += 1) {
      ctx.strokeStyle = 'rgba(80,40,18,0.28)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(i * 4, -150);
      ctx.quadraticCurveTo(i * 15, 0, i * 3, 160);
      ctx.stroke();
    }
    ctx.fillStyle = fade(ctx, -150, 160, '#7a3f22', '#4d2413', '#34160b');
    blob([0, -152, 62, -120, 58, 70, 0, 164, -58, 70, -62, -120, 0, -152]);
    ctx.fillStyle = 'rgba(255,214,170,0.3)';
    blob([-20, -112, 2, -90, 0, 20, -20, 92, -38, 20, -40, -80, -20, -112]);
  });
  // Tomato: a pale drop with a fine down.
  seed(544, 935, (shadow) => {
    ctx.rotate(0.3);
    if (!shadow) {
      for (let i = 0; i < 420; i += 1) {
        const angle = roll(0, Math.PI * 2);
        const [x, y] = [Math.cos(angle) * 122, Math.sin(angle) * 140 + 14];
        ctx.strokeStyle = `rgba(255,236,196,${roll(0.15, 0.5)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x * 0.93, y * 0.93);
        ctx.lineTo(x * roll(1.02, 1.13), y * roll(1.02, 1.13));
        ctx.stroke();
      }
      ctx.fillStyle = fade(ctx, -170, 170, '#f7e3b4', '#e6c78a', '#c39a5c');
    }
    blob([0, -178, 40, -120, 128, -70, 126, 40, 122, 126, 60, 160, 0, 158, -60, 160, -122, 126, -126, 40, -128, -70, -40, -120, 0, -178]);
    if (shadow) return;
    ctx.strokeStyle = 'rgba(150,104,52,0.5)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(4, 34, 70, Math.PI * 0.75, Math.PI * 2.1);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,250,230,0.45)';
    blob([-54, -60, -20, -70, -24, -10, -56, 26, -84, 10, -80, -44, -54, -60]);
  });
  const dark = ctx.createRadialGradient(540, 900, 420, 540, 960, 1150);
  dark.addColorStop(0, 'rgba(10,5,3,0)');
  dark.addColorStop(1, 'rgba(10,5,3,0.75)');
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Over the darkened edges, and centered like every other text of the video.
  ctx.font = '800 60px "Tall Tree Inter"';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#0e0f13';
  ctx.fillStyle = '#ffffff';
  for (const [name, baseline] of [['Redwood', 352], ['Tomato', 764]]) {
    ctx.strokeText(name, 540, baseline);
    ctx.fillText(name, 540, baseline);
  }
  return canvas;
}

/** Morning in the forest: rows of trees that fade into the mist, and one that stands above them all. */
function forest() {
  const [canvas, ctx] = page();
  const roll = dice(29);
  ctx.fillStyle = fade(ctx, 0, HEIGHT, '#2f5d6b', '#7fa9a0', '#e9d9a8', '#c9c08f', '#35513f');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  glow(ctx, 800, 820, 760, '255,240,196', 0.75);
  for (const [rows, base, height, tone, haze] of [[15, 1420, 470, '#86a694', 0.5], [12, 1490, 600, '#5d8573', 0.45], [9, 1590, 740, '#3c6553', 0.35]]) {
    for (let i = 0; i < rows; i += 1) {
      redwood(ctx, {
        x: ((i + roll(0.2, 0.8)) / rows) * WIDTH, base: base + roll(-20, 30), height: height * roll(0.75, 1.05), width: height * 0.045,
        bark: [tone, tone], leaf: [tone], seed: 100 + Math.floor(roll(0, 9000)), bare: 0.2,
      });
    }
    mist(ctx, base - 60, 230, '236,228,196', haze);
  }
  redwood(ctx, { x: 540, base: 1700, height: 1010, width: 92, bark: BARK, leaf: GREENS, seed: 77 });
  ctx.fillStyle = fade(ctx, 1600, HEIGHT, 'rgba(28,48,34,0)', '#1f3828', '#0f2018');
  ctx.fillRect(0, 1600, WIDTH, HEIGHT - 1600);
  for (let i = 0; i < 230; i += 1) {
    const [x, y, size] = [roll(-20, WIDTH + 20), roll(1690, HEIGHT + 20), roll(40, 110)];
    ctx.strokeStyle = ['#2f5a3c', '#3d6d45', '#1c3a29', '#54834e'][Math.floor(roll(0, 4))];
    ctx.lineWidth = 5;
    for (const lean of [-0.9, -0.45, 0, 0.45, 0.9]) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + lean * size * 0.5, y - size * 0.8, x + lean * size, y - size * 0.55);
      ctx.stroke();
    }
  }
  return canvas;
}

/** The trunk seen close, three frames tall, for the clip to climb. */
function trunk() {
  const tall = HEIGHT * 3;
  const [canvas, ctx] = page(WIDTH, tall);
  const roll = dice(53);
  ctx.fillStyle = fade(ctx, 0, tall, '#f1e3b4', '#a9c3a6', '#5f8a76', '#2b4a3c', '#14271f');
  ctx.fillRect(0, 0, WIDTH, tall);
  for (let i = 0; i < 13; i += 1) {
    const [x, width] = [roll(0, WIDTH), roll(26, 74)];
    ctx.fillStyle = `rgba(30,58,46,${roll(0.18, 0.42)})`;
    ctx.fillRect(x, 0, width, tall);
  }
  for (let i = 0; i < 9; i += 1) mist(ctx, roll(0, tall), 420, '240,234,206', 0.28);
  redwood(ctx, { x: 540, base: tall + 60, height: tall * 1.12, width: 660, bark: BARK, leaf: GREENS, seed: 19, bare: 1 });
  glow(ctx, 860, 500, 1100, '255,240,196', 0.5);
  return canvas;
}

/** Twenty seconds of slow chords, each note a soft bell over a low pad. */
function music() {
  const [rate, seconds] = [48000, 20];
  const samples = new Float32Array(rate * seconds);
  const add = (start, length, pitch, volume, attack) => {
    for (let i = 0; i < length * rate && start * rate + i < samples.length; i += 1) {
      const t = i / rate;
      const shape = Math.min(1, t / attack) * Math.min(1, (length - t) / (length * 0.6)) ** 2;
      samples[Math.floor(start * rate) + i] += volume * shape * (Math.sin(2 * Math.PI * pitch * t) + 0.25 * Math.sin(4 * Math.PI * pitch * t));
    }
  };
  const chords = [[110, 220, 261.63, 329.63], [87.31, 220, 261.63, 349.23], [130.81, 196, 261.63, 329.63], [98, 196, 246.94, 293.66]];
  for (let bar = 0; bar < 8; bar += 1) {
    const [low, ...notes] = chords[bar % 4];
    add(bar * 2.5, 3.4, low, 0.16, 0.5);
    for (const note of notes) add(bar * 2.5, 3.2, note, 0.05, 0.7);
    [0, 1, 2, 1].forEach((n, k) => add(bar * 2.5 + k * 0.625, 1.6, notes[n] * 2, 0.06, 0.01));
  }
  return [samples, rate];
}

/** Draws everything into the item of that project. The license files are in the repository. */
export function drawTallTree(project) {
  const assets = join(project, 'work', 'tall-tree', 'assets');
  mkdirSync(assets, { recursive: true });
  for (const [name, draw] of [['seeds', seeds], ['forest', forest]]) writeFileSync(join(assets, `${name}.png`), draw().toBuffer('image/png'));
  writeWav(join(assets, 'music.wav'), ...music());
  const temp = mkdtempSync(join(tmpdir(), 'sf-tall-tree-'));
  try {
    const tall = join(temp, 'trunk.png');
    writeFileSync(tall, trunk().toBuffer('image/png'));
    // Four seconds, from the ground up.
    ffmpeg(['-y', '-loop', '1', '-framerate', '30', '-t', '4', '-i', tall, '-vf', `crop=${WIDTH}:${HEIGHT}:0:'(ih-${HEIGHT})*(1-t/4)',format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', join(assets, 'climb.mp4')]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return assets;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`drawn in ${drawTallTree(resolve(process.argv[2] ?? fileURLToPath(new URL('../examples/demo-channel', import.meta.url))))}`);
}
