// Layout and drawing. All text is placed inside the safe area, and the exact
// boxes used are returned so `check` can verify them independently.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { FONT_FILE } from './glyphs.mjs';
import { ease } from './motion.mjs';
import { drawLogo, drawNebula, drawOrbit, drawPlanet, drawStars } from './space.mjs';

const FONT = 'ShortForge Inter';
GlobalFonts.registerFromPath(fileURLToPath(FONT_FILE), FONT);

export const WIDTH = 1080;
export const HEIGHT = 1920;
const MARGIN = 24;
const USABLE = 0.75; // of the safe area's width, the least left for texts in the middle of the frame
/**
 * Smallest font size (px) for a credit or a caption: 2% of the frame height.
 * At README width (~300 px, a 0.28 scale) that is still about 10 px tall.
 * `check` verifies it on the rendered boxes.
 */
export const MIN_TEXT = Math.round(HEIGHT * 0.02);
// A picture takes the whole frame but this margin, never cropped.
const IMAGE_INSET = 24;
const STYLE = {
  text: { weight: 800, max: 112, min: 40, lines: 4, color: '#ffd166' },
  label: { weight: 600, max: 36, min: 28, lines: 1, color: '#67e8f9', spacing: 12 },
  note: { weight: 500, max: 40, min: MIN_TEXT, lines: 1, color: 'rgba(255,255,255,0.6)' },
  line: { weight: 500, max: 50, min: MIN_TEXT, lines: 1, color: 'rgba(255,255,255,0.82)' },
  caption: { weight: 600, max: 60, min: MIN_TEXT, lines: 3, color: '#ffffff', plate: 'rgba(0,0,0,0.55)', padding: 28 },
};

/** Safe margins as a rectangle. */
export const safeRect = ({ top, right, bottom, left }) => ({ x: left, y: top, width: WIDTH - left - right, height: HEIGHT - top - bottom });

/**
 * Where the middle of every text goes: the middle of the frame. When the safe area is
 * so far to one side that this would leave less than USABLE of its width, the middle
 * of the area. The engine has the same rule.
 */
export function axisOf({ width }, { left, right: edge }) {
  const half = width / 2;
  return 2 * Math.min(half - left, edge - half) >= USABLE * (edge - left) ? { x: half, of: 'the frame' } : { x: Math.round((left + edge) / 2), of: 'the safe area' };
}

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
export function layout(ctx, text, kind, safe, { max, look = kind } = {}) {
  const style = STYLE[look];
  const padding = style.padding ?? 0;
  const maxWidth = safe.width - 2 * (MARGIN + padding);
  for (let size = max ?? style.max; size >= style.min; size -= 2) {
    ctx.font = `${style.weight} ${size}px "${FONT}"`;
    ctx.letterSpacing = `${style.spacing ?? 0}px`;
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
      return { text, kind, look, lines, size, lineHeight, x, y: Math.max(y, safe.y + MARGIN), width, height };
    }
  }
  throw new Error(`text does not fit the safe area, shorten it: "${text}"`);
}

/**
 * What a drawn text box really paints, for "check": the rows its letters reach
 * ("ink"), which leave out the empty part of each line, and the plate behind it,
 * or null. "image" says the scene has a picture, "plain" a caption with no plate.
 * The same geometry as drawText.
 */
export function painted({ kind, text, size, x, y, width, height }, { image = false, plain = false } = {}) {
  const line = plain && kind === 'caption';
  const style = STYLE[line ? 'line' : kind];
  const padding = style.padding ?? 0;
  const ctx = createCanvas(8, 8).getContext('2d');
  ctx.font = `${style.weight} ${size}px "${FONT}"`;
  ctx.textBaseline = 'middle';
  const { actualBoundingBoxAscent: above, actualBoundingBoxDescent: below } = ctx.measureText(text);
  // From an edge of the box to the middle of the line next to it.
  const middle = padding + Math.round(size * 1.22) / 2;
  const ink = { x: x + padding, y: y + middle - above, width: width - 2 * padding, height: height - 2 * middle + above + below };
  if (style.plate) return { ink, plate: { x, y, width, height } };
  return { ink, plate: image && !line ? { x: x - 24, y: y - 2, width: width + 48, height: height + 4 } : null };
}

function drawText(ctx, block, time, safe) {
  const style = STYLE[block.look];
  ctx.save();
  if (block.fade) {
    // Fades in while sliding up a little, into its final box.
    const t = ease((time - block.start - (block.delay ?? 0)) / block.fade);
    ctx.globalAlpha = t;
    ctx.translate(0, (1 - t) * 24);
  }
  if (style.plate) {
    ctx.fillStyle = style.plate;
    ctx.beginPath();
    ctx.roundRect(block.x, block.y, block.width, block.height, 24);
    ctx.fill();
  } else if (block.plate) {
    // Over a picture, a dark plate keeps the text readable. It does not move it,
    // and it never passes the safe area.
    ctx.save();
    ctx.beginPath();
    ctx.rect(safe.x, safe.y, safe.width, safe.height);
    ctx.clip();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.roundRect(block.x - 24, block.y - 2, block.width + 48, block.height + 4, 20);
    ctx.fill();
    ctx.restore();
  }
  ctx.font = `${style.weight} ${block.size}px "${FONT}"`;
  ctx.letterSpacing = `${style.spacing ?? 0}px`;
  ctx.fillStyle = block.color ?? style.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  block.lines.forEach((line, i) => {
    ctx.fillText(line, block.x + block.width / 2, block.y + (style.padding ?? 0) + block.lineHeight * (i + 0.5));
  });
  if (block.rule) {
    // A short divider that draws itself out from the middle.
    const half = 70 * ease((time - block.start - (block.delay ?? 0) - 0.2) / 0.8);
    ctx.fillStyle = 'rgba(103,232,249,0.8)';
    ctx.fillRect(block.x + block.width / 2 - half, block.y + block.height + 14, half * 2, 3);
  }
  ctx.letterSpacing = '0px';
  ctx.restore();
}

/**
 * Draws the space layers in plan order. Returns false if the scene has none.
 * A `camera` layer pushes in slowly over the whole video; text stays still.
 */
function drawSpace(ctx, layers, { local, time, total }) {
  const camera = layers.find((l) => l.type === 'camera');
  ctx.save();
  if (camera) {
    const scale = 1 + (camera.zoom ?? 0.05) * (time / total);
    ctx.translate(WIDTH / 2, HEIGHT / 2);
    ctx.scale(scale, scale);
    ctx.translate(-WIDTH / 2, -HEIGHT / 2);
  }
  let drawn = false;
  for (const layer of layers) {
    if (layer.type === 'stars') drawStars(ctx, layer, time);
    else if (layer.type === 'nebula') drawNebula(ctx, layer);
    else if (layer.type === 'planet') drawPlanet(ctx, layer, local, time);
    else if (layer.type === 'orbit') drawOrbit(ctx, layer, local);
    else if (layer.type === 'logo') drawLogo(ctx, layer, local);
    else continue;
    drawn = true;
  }
  ctx.restore();
  return drawn;
}

/** Draws one frame. `shot` holds the scene's layers and the blocks visible now. */
export function drawFrame(ctx, { color = '#0b1330', layers = [], image, blocks, time, local = time, total, safe }) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const cx = safe.x + safe.width / 2;
  const cy = safe.y + safe.height * 0.55;
  const space = drawSpace(ctx, layers, { local, time, total });
  if (image) {
    const scale = Math.min((WIDTH - 2 * IMAGE_INSET) / image.width, (HEIGHT - 2 * IMAGE_INSET) / image.height);
    ctx.drawImage(image, (WIDTH - image.width * scale) / 2, (HEIGHT - image.height * scale) / 2, image.width * scale, image.height * scale);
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
  if (!space) {
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(0, 0, WIDTH * Math.min(1, time / total), 10);
  }
  for (const block of blocks) drawText(ctx, block, time, safe);
}

/**
 * The marks on a frame of the contact sheet, drawn at x, y and "width" wide: a
 * light shade over what the platforms cover, outside the safe area, and a thin
 * dashed line where the middle of the texts goes (axisOf). Both let the frame be
 * seen through.
 */
export function markFrame(ctx, x, y, width, safe) {
  const s = width / WIDTH;
  const height = HEIGHT * s;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.rect(x + safe.x * s, y + safe.y * s, safe.width * s, safe.height * s);
  ctx.fill('evenodd');
  const middle = x + Math.round(axisOf({ width: WIDTH }, { left: safe.x, right: safe.x + safe.width }).x * s);
  ctx.setLineDash([10, 8]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,255,160,0.9)';
  ctx.beginPath();
  // On a whole pixel, so the line is two pixels wide and not three faint ones.
  ctx.moveTo(middle, y);
  ctx.lineTo(middle, y + height);
  ctx.stroke();
  ctx.restore();
}

/** The grid of a contact sheet: thumbnails, the gap around them and the line for their label. */
export const SHEET = { width: 360, height: 640, gap: 16, label: 40, columns: 4 };

// Said in qa-input/video.json, to whoever reads the sheet.
const SHEET_MARKS = {
  centerLine: 'the dashed green line down each frame: where the middle of each text goes. With the usual margins it is the center of the video',
  shaded: 'the darker band around each frame: what the apps of the platforms cover',
};

/**
 * Saves a sheet of "frames" frames, and beside it what it is: which marks it has
 * and of which bytes. A sheet with no such record is one from before the marks.
 */
export function writeSheet(file, jpeg, frames) {
  writeFileSync(file, jpeg);
  writeFileSync(file.replace(/\.jpg$/, '.json'), `${JSON.stringify({
    version: 1, marks: SHEET_MARKS, frames, sheetSha256: createHash('sha256').update(jpeg).digest('hex'),
  }, null, 2)}\n`);
}

/** Contact sheet: labelled thumbnails with the marks of markFrame. */
export function contactSheet(shots, safe) {
  const { width: w, height: h, gap, label } = SHEET;
  const columns = Math.min(SHEET.columns, shots.length);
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
    markFrame(ctx, x, y, w, safe);
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 24px "${FONT}"`;
    ctx.textBaseline = 'top';
    ctx.fillText(`${i + 1} · ${shot.time.toFixed(1)}s`, x, y + h + 8);
  });
  return sheet;
}
