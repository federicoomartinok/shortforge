// Layout and drawing. All text is placed inside the safe area, and the exact
// boxes used are returned so `check` can verify them independently.
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { count, ease } from './motion.mjs';
import { drawGlow, drawPlanet, drawRain, drawStars } from './space.mjs';

const FONT = 'ShortForge Inter';
GlobalFonts.registerFromPath(fileURLToPath(new URL('./fonts/Inter-Variable.ttf', import.meta.url)), FONT);

export const WIDTH = 1080;
export const HEIGHT = 1920;
const MARGIN = 24;
const STYLE = {
  text: { weight: 800, max: 112, min: 40, lines: 4, color: '#ffd166' },
  note: { weight: 600, max: 36, min: 28, lines: 1, color: 'rgba(255,255,255,0.8)' },
  caption: { weight: 600, max: 60, min: 34, lines: 3, color: '#ffffff', plate: 'rgba(0,0,0,0.55)', padding: 28 },
};

/** Safe margins as a rectangle. */
export const safeRect = ({ top, right, bottom, left }) => ({ x: left, y: top, width: WIDTH - left - right, height: HEIGHT - top - bottom });

/** Splits narration into short caption chunks of similar length, breaking at punctuation. */
export function chunks(narration, size = 7) {
  return narration.split(/(?<=[.;:!?])\s+/).flatMap((sentence) => {
    const words = sentence.split(/\s+/).filter(Boolean);
    const parts = Math.ceil(words.length / size);
    return Array.from({ length: parts }, (_, i) =>
      words.slice(Math.round((i * words.length) / parts), Math.round(((i + 1) * words.length) / parts)).join(' '));
  });
}

function wrap(ctx, text, width) {
  const lines = [''];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (ctx.measureText(next).width <= width || !lines.at(-1)) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  return lines;
}

/** Narrows the wrap width while the line count holds, to avoid orphan words. */
function balance(ctx, text, width) {
  let best = wrap(ctx, text, width);
  for (let w = width - 20; w > width / 2; w -= 20) {
    const next = wrap(ctx, text, w);
    if (next.length !== best.length || next.some((l) => ctx.measureText(l).width > width)) break;
    best = next;
  }
  return best;
}

/** Shrinks the font until the text fits the width and line limit. */
export function layout(ctx, text, kind, safe, max) {
  const style = STYLE[kind];
  const padding = style.padding ?? 0;
  const maxWidth = safe.width - 2 * (MARGIN + padding);
  for (let size = max ?? style.max; size >= style.min; size -= 2) {
    ctx.font = `${style.weight} ${size}px "${FONT}"`;
    const lines = balance(ctx, text, maxWidth);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if (lines.length <= style.lines && widest <= maxWidth) {
      const lineHeight = Math.round(size * 1.22);
      const width = Math.ceil(widest) + 2 * padding;
      const height = lines.length * lineHeight + 2 * padding;
      const x = Math.round(safe.x + (safe.width - width) / 2);
      const y = Math.round(kind === 'caption' ? safe.y + safe.height - MARGIN - height
        // A note is a footnote: the lowest line of the safe area.
        : kind === 'note' ? safe.y + safe.height - height - 4
          : safe.y + safe.height * 0.2 - height / 2);
      return { text, kind, lines, size, lineHeight, x, y: Math.max(y, safe.y + MARGIN), width, height };
    }
  }
  throw new Error(`text does not fit the safe area, shorten it: "${text}"`);
}

/** Splits a caption into words, each with the moment it starts to be highlighted. */
export function wordTimes(lines, start, end) {
  const total = lines.join('').replaceAll(' ', '').length;
  let done = 0;
  return lines.map((line) => line.split(' ').map((word) => {
    const at = start + ((end - start) * done) / total;
    done += word.length;
    return { word, at };
  }));
}

/** Karaoke line: words already said are white, the current one is highlighted. */
function drawWords(ctx, words, cx, y, current, highlight) {
  const space = ctx.measureText(' ').width;
  const widths = words.map((w) => ctx.measureText(w.word).width);
  let x = cx - (widths.reduce((sum, w) => sum + w, 0) + space * (words.length - 1)) / 2;
  ctx.textAlign = 'left';
  words.forEach((w, i) => {
    ctx.fillStyle = w === current ? highlight : w.at < current.at ? '#ffffff' : 'rgba(255,255,255,0.5)';
    ctx.fillText(w.word, x, y);
    x += widths[i] + space;
  });
}

function drawText(ctx, block, time) {
  const style = STYLE[block.kind];
  const cx = block.x + block.width / 2;
  ctx.save();
  if (block.enter) {
    // Grows into its final box, so it never leaves the safe area.
    const t = ease((time - block.start) / block.enter);
    const cy = block.y + block.height / 2;
    ctx.globalAlpha = 0.55 + 0.45 * t;
    ctx.translate(cx, cy);
    ctx.scale(0.8 + 0.2 * t, 0.8 + 0.2 * t);
    ctx.translate(-cx, -cy);
  }
  if (style.plate) {
    ctx.fillStyle = style.plate;
    ctx.beginPath();
    ctx.roundRect(block.x, block.y, block.width, block.height, 24);
    ctx.fill();
  }
  ctx.font = `${style.weight} ${block.size}px "${FONT}"`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const current = block.words?.flat().findLast((w) => w.at <= time + 1e-6) ?? block.words?.[0][0];
  const progress = block.count ? (time - block.start) / block.count : 1;
  block.lines.forEach((line, i) => {
    const y = block.y + (style.padding ?? 0) + block.lineHeight * (i + 0.5);
    if (current) {
      drawWords(ctx, block.words[i], cx, y, current, block.highlight);
      return;
    }
    const shown = count(line, progress);
    if (block.color) {
      // A dark edge and a colored halo keep large titles readable over the planet.
      ctx.shadowColor = block.color;
      ctx.shadowBlur = 36;
      ctx.strokeStyle = 'rgba(5,8,30,0.85)';
      ctx.lineWidth = block.size * 0.09;
      ctx.lineJoin = 'round';
      ctx.strokeText(shown, cx, y);
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle = block.color ?? style.color;
    ctx.fillText(shown, cx, y);
  });
  ctx.restore();
}

/** Draws the space layers in plan order. Returns false if the scene has none. */
function drawSpace(ctx, layers, time, local) {
  const orbits = layers.filter((l) => l.type === 'orbit');
  let drawn = false;
  for (const layer of layers) {
    if (layer.type === 'stars') drawStars(ctx, layer, time, local);
    else if (layer.type === 'planet') drawPlanet(ctx, layer, orbits, time, local);
    else if (layer.type === 'rain') drawRain(ctx, layer, time);
    else if (layer.type === 'glow') {
      drawGlow(ctx, (layer.x ?? 0.5) * WIDTH, (layer.y ?? 0.5) * HEIGHT, layer.radius ?? 700, layer.color ?? '#e879f9', layer.strength);
    } else continue;
    drawn = true;
  }
  return drawn;
}

/** Draws one frame. `shot` holds the scene's layers and the blocks visible now. */
export function drawFrame(ctx, { color = '#0b1330', accent = '#ffd166', layers = [], image, blocks, time, local = time, total, safe }) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const cx = safe.x + safe.width / 2;
  const cy = safe.y + safe.height * 0.55;
  const space = drawSpace(ctx, layers, time, local);
  if (image) {
    const box = Math.min(safe.width, safe.height * 0.45);
    const scale = box / Math.max(image.width, image.height);
    ctx.drawImage(image, cx - (image.width * scale) / 2, cy - (image.height * scale) / 2, image.width * scale, image.height * scale);
  } else if (!space) {
    // A simple original motif so the frame is never static.
    ctx.strokeStyle = 'rgba(255,209,102,0.35)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, 300, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#e8a33d';
    ctx.beginPath();
    ctx.arc(cx, cy, 150, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx + 300 * Math.cos(time * 0.6), cy + 300 * Math.sin(time * 0.6), 28, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, WIDTH * Math.min(1, time / total), 10);
  for (const block of blocks) drawText(ctx, block, time);
}

/** Contact sheet: labelled thumbnails with the safe area outlined. */
export function contactSheet(shots, safe) {
  const [w, h, gap, label, columns] = [360, 640, 16, 40, Math.min(4, shots.length)];
  const rows = Math.ceil(shots.length / columns);
  const sheet = createCanvas(columns * (w + gap) + gap, rows * (h + label + gap) + gap);
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#777777';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  const full = createCanvas(WIDTH, HEIGHT);
  shots.forEach((shot, i) => {
    drawFrame(full.getContext('2d'), shot);
    const x = gap + (i % columns) * (w + gap);
    const y = gap + Math.floor(i / columns) * (h + label + gap);
    ctx.drawImage(full, x, y, w, h);
    const s = w / WIDTH;
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = 'rgba(0,255,160,0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + safe.x * s, y + safe.y * s, safe.width * s, safe.height * s);
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 24px "${FONT}"`;
    ctx.textBaseline = 'top';
    ctx.fillText(`${i + 1} · ${shot.time.toFixed(1)}s`, x, y + h + 8);
  });
  return sheet;
}
