// Where each text really is in the finished video, from its pixels, to compare
// with where the engine says it drew it.
//
// A text is letters of a known color, each one with a dark outline all around.
// Something light behind it, even touching the outline, is not a letter: its own
// edge is not all outline. Nor is something that moves while the text is still,
// or that is there right before or after the text.
import { spawn } from 'node:child_process';
import { binary } from './engine.mjs';

const AROUND = 40; // pixels looked at on each side of the declared box
const LIGHT = 0.45; // from the outline's color (0) to the letter's (1): half way is the edge of a letter
const DARK = 0.15; // up to here it is the outline: a dark blue sky is not
const RING = 3; // pixels of outline around a letter, at the least
const OFF_LINE = 70; // how far from the colors between those two a pixel can be
const RINGED = 0.85; // of the edge of a letter, what must have the outline next to it
const ENTRY = 30; // how far from its place a text can be while it comes in
const PIECE = 0.012; // of the square of the font size, the smallest piece of a letter: a dot or an accent
const FLAT = 0.12; // how far from the letter's own color its inside can be
const STILL = 0.8; // of a letter, what must be there in the other frames too
const SAME = 0.6; // of a piece, what must be there without the text to be of the picture
const EDGED = 0.5; // of the outline of a piece, what must be dark without the text to be of the picture
const WHOLE = 0.97; // of a piece and its outline, what must be there without the text to be the same piece
const DRIFT = 5; // pixels a picture that moves slowly can go meanwhile
/** The credit is drawn a little darker than the other texts. */
const CREDIT = 0.83;

export const NEVER_STILL = 'it is never still';
export const TOLERANCE = 6; // pixels between a side as declared and as measured

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** How much of a letter's color a pixel has, from the outline's: 0 to 1, or -1 for another color. */
function scale(from, to) {
  const way = to.map((c, i) => c - from[i]);
  const long = way.reduce((sum, d) => sum + d * d, 0);
  return (r, g, b) => {
    const at = ((r - from[0]) * way[0] + (g - from[1]) * way[1] + (b - from[2]) * way[2]) / long;
    const on = Math.max(0, Math.min(1, at));
    const off = Math.hypot(r - from[0] - on * way[0], g - from[1] - on * way[1], b - from[2] - on * way[2]);
    return off > OFF_LINE ? -1 : at;
  };
}

/** The frames a text is looked at in: still, and spread over the time it stays. */
export function framesOf({ still, end }, scene) {
  const last = Math.min(end, scene.end) - 1;
  if (still > last) return [];
  return [...new Set([still, Math.round((still + last) / 2), last])];
}

const over = (a, b, room = 0) => a.x < b.x + b.width + room && b.x < a.x + a.width + room && a.y < b.y + b.height + room && b.y < a.y + a.height + room;

/** The frames of the scene right before and after a text, each with the texts it has near the place of this one. */
const besides = (text, scene) => [text.start - 1, text.end].filter((frame) => frame >= scene.start && frame < scene.end)
  .map((frame) => ({ frame, texts: scene.texts.filter((t) => t.start <= frame && frame < t.end && over(t.box, text.box, AROUND + ENTRY)).map((t) => ({ box: t.box, room: frame >= t.still ? 2 : ENTRY })) }));

/** The rectangle some pixels of a window take. */
function boundsOf(pixels, width) {
  let [left, top, right, bottom] = [Infinity, Infinity, 0, 0];
  for (const i of pixels) {
    const x = i % width;
    const y = (i - x) / width;
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The letters in one frame of a window: which pixels are of some letter, and each letter's own. */
function letters(pixels, { width, height }, { shades, outline, piece }) {
  const size = width * height;
  const light = new Uint8Array(size);
  const dark = new Uint8Array(size);
  const flat = new Uint8Array(size); // the very color of a letter, not near it
  for (let i = 0; i < size; i += 1) {
    const [r, g, b] = [pixels[3 * i], pixels[3 * i + 1], pixels[3 * i + 2]];
    for (const shade of shades) {
      const at = shade(r, g, b);
      if (at >= LIGHT) light[i] = 1;
      if (Math.abs(at - 1) <= FLAT) flat[i] = 1;
      if (at >= LIGHT) continue;
      if (at >= 0 ? at < DARK : r + g + b < 90) dark[i] = 1;
    }
  }
  const reach = outline + 2;
  const seen = new Uint8Array(size);
  const found = [];
  for (let start = 0; start < size; start += 1) {
    if (!light[start] || seen[start]) continue;
    const own = [start];
    seen[start] = 1;
    let edge = 0;
    let ringed = 0;
    let cut = false; // it goes on past the window
    for (let n = 0; n < own.length; n += 1) {
      const x = own[n] % width;
      const y = (own[n] - x) / width;
      if (!x || !y || x === width - 1 || y === height - 1) cut = true;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const [nx, ny] = [x + dx, y + dy];
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (light[next]) {
          if (!seen[next]) {
            seen[next] = 1;
            own.push(next);
          }
        } else if (!dx !== !dy) {
          edge += 1;
          for (let k = 1; k <= reach; k += 1) {
            const [px, py] = [x + dx * k, y + dy * k];
            if (px < 0 || py < 0 || px >= width || py >= height) break;
            if (dark[py * width + px]) {
              ringed += 1;
              break;
            }
          }
        }
      }
    }
    if (!cut && own.length >= piece && ringed >= edge * RINGED && own.filter((i) => flat[i]).length >= own.length / 4) found.push(own);
  }
  return { light, dark, found };
}

/** Marks some pixels of a window and the ones around them. */
function spread(pixels, room, { width, height }, map = new Uint8Array(width * height)) {
  for (const i of pixels) {
    const x = i % width;
    const y = (i - x) / width;
    for (let ny = Math.max(0, y - room); ny <= Math.min(height - 1, y + room); ny += 1) map.fill(1, ny * width + Math.max(0, x - room), ny * width + Math.min(width, x + room + 1));
  }
  return map;
}
function marked(map) {
  const pixels = [];
  for (let i = 0; i < map.length; i += 1) if (map[i]) pixels.push(i);
  return pixels;
}

/** An expression for some frames. In halves, as FFmpeg refuses a sum of more than 100 terms in a row. */
const anyOf = (frames) => (frames.length === 1 ? `eq(n,${frames[0]})`
  : `(${anyOf(frames.slice(0, frames.length >> 1))}+${anyOf(frames.slice(frames.length >> 1))})`);

/** Reads some frames of a video, in order, as RGB. */
async function read(video, frames, { width, height }, take) {
  const child = spawn(binary(), ['-v', 'error', '-i', video, '-map', '0:v:0', '-vf',
    `select='${anyOf(frames)}',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  child.stderr.on('data', (part) => { said = (said + part).slice(-2000); });
  const ended = new Promise((done, fail) => {
    child.once('error', fail);
    child.once('close', done);
  });
  ended.catch(() => {}); // it is awaited below, after the frames
  const frame = Buffer.allocUnsafe(width * height * 3);
  let filled = 0;
  let count = 0;
  for await (const part of child.stdout) {
    for (let at = 0; at < part.length;) {
      const n = part.copy(frame, filled, at);
      filled += n;
      at += n;
      if (filled === frame.length) {
        take(frames[count], frame);
        count += 1;
        filled = 0;
      }
    }
  }
  const code = await ended;
  if (code !== 0 || count !== frames.length) throw new Error(`FFmpeg gave ${count} of ${frames.length} frames${said ? `: ${said.trim().split('\n')[0].slice(0, 200)}` : ''}`);
}

/**
 * Measures every text of a composition in the video. One result per text:
 *   "match", or "off" when some side is more than TOLERANCE away, with both boxes;
 *   "not-found", when its place has no letter; "not-measured", with the reason.
 */
export async function measure(video, { frame, colors, scenes }) {
  const [text, highlight, dark] = [colors.text, colors.highlight, colors.outline].map(rgb);
  const jobs = scenes.flatMap((scene) => scene.texts.map((t) => {
    const [x, y] = [Math.max(0, Math.floor(t.box.x) - AROUND), Math.max(0, Math.floor(t.box.y) - AROUND)];
    const window = { x, y, width: Math.min(frame.width, Math.ceil(t.box.x + t.box.width) + AROUND) - x, height: Math.min(frame.height, Math.ceil(t.box.y + t.box.height) + AROUND) - y };
    const shown = t.kind === 'credit' ? [text.map((c, i) => CREDIT * c + (1 - CREDIT) * dark[i])] : [text, highlight];
    return { scene, text: t, window, shades: shown.map((color) => scale(dark, color)), frames: framesOf(t, scene), beside: besides(t, scene), views: [], there: [] };
  }));
  const wanted = [...new Set(jobs.flatMap((j) => (j.frames.length ? [...j.frames, ...j.beside.map((q) => q.frame)] : [])))].sort((a, b) => a - b);
  if (wanted.length) await read(video, wanted, frame, (n, pixels) => {
    for (const job of jobs) {
      const beside = job.beside.find((q) => q.frame === n);
      if (!job.frames.length || !(beside || job.frames.includes(n))) continue;
      const { x, y, width, height } = job.window;
      const part = Buffer.allocUnsafe(width * height * 3);
      for (let row = 0; row < height; row += 1) pixels.copy(part, row * width * 3, ((y + row) * frame.width + x) * 3, ((y + row) * frame.width + x + width) * 3);
      const view = letters(part, job.window, { shades: job.shades, outline: job.text.outline, piece: PIECE * job.text.size ** 2 });
      if (beside) {
        // What looks like a letter there and is of no other text: a light wall behind one does not.
        const map = new Uint8Array(width * height);
        for (const own of view.found) {
          const spot = boundsOf(own, width);
          if (!beside.texts.some(({ box, room }) => over({ ...spot, x: x + spot.x, y: y + spot.y }, box, room))) spread(own, DRIFT, job.window, map);
        }
        job.there.push({ map, light: view.light, near: spread(marked(view.light), DRIFT, job.window), dark: spread(marked(view.dark), DRIFT, job.window) });
      } else job.views.push(view);
    }
  });
  return jobs.map((job) => {
    const { scene, text: t, window, views, there } = job;
    const base = { scene: scene.id, id: t.id, kind: t.kind, text: t.text };
    if (!views.length) return { ...base, status: 'not-measured', reason: NEVER_STILL };
    const { found } = views.at(-1);
    const share = (own, map) => own.filter((i) => map[i]).length / own.length;
    const ringOf = (own) => {
      const body = new Set(own);
      return marked(spread(own, RING, window)).filter((i) => !body.has(i));
    };
    // A piece of the picture was there without the text, and had its dark edge. A
    // letter over something light has a new one.
    const ofPicture = (own) => {
      const alike = there.filter(({ map }) => share(own, map) >= SAME);
      return alike.length > 0 && alike.some(({ dark: before }) => share(ringOf(own), before) >= EDGED);
    };
    // The very same piece without the text: not a letter that fell on one.
    const unchanged = (own) => there.some(({ near, dark: before }) => share(own, near) >= WHOLE && share(ringOf(own), before) >= WHOLE);
    const wasLight = (own) => there.some(({ light }) => share(own, light) >= SAME);
    const o = t.outline;
    const boxOf = (pieces) => {
      const ink = boundsOf(pieces.flat(), window.width);
      return { x: window.x + ink.x - o, y: window.y + ink.y - o, width: ink.width + 2 * o, height: ink.height + 2 * o };
    };
    const sides = (b) => [b.x, b.y, b.x + b.width, b.y + b.height];
    const fits = (box) => sides(box).every((side, i) => Math.abs(side - sides(t.box)[i]) <= TOLERANCE);
    const inPlace = (own) => sides(boxOf([own])).every((side, i) => (i < 2 ? sides(t.box)[i] - side : side - sides(t.box)[i]) <= TOLERANCE);

    const still = found.filter((own) => views.every(({ light }) => share(own, light) >= STILL));
    const kept = still.filter((own) => !ofPicture(own));
    const box = kept.length ? boxOf(kept) : null;
    if (box && fits(box)) return { ...base, status: 'match', frame: job.frames.at(-1), declared: t.box, measured: box };
    if (!there.length) {
      // With no frame without the text, nothing tells a letter from a piece of the picture next to it.
      const inside = kept.filter(inPlace);
      if (inside.length && inside.length < kept.length && fits(boxOf(inside))) return { ...base, status: 'not-measured', reason: 'the picture has something like a letter next to it, and the text is there for the whole scene' };
    } else {
      // With one, a piece out of place that was already light can be of the picture, and
      // one taken for the picture can be a letter. Only when that explains it all, and
      // not when what is seen has the size of the text: that is the text, elsewhere.
      const elsewhere = box && Math.abs(box.width - t.box.width) <= TOLERANCE && Math.abs(box.height - t.box.height) <= TOLERANCE;
      const likely = still.filter((own) => inPlace(own) && (kept.includes(own) || !unchanged(own)));
      if (!elsewhere && kept.every((own) => inPlace(own) || wasLight(own)) && likely.length && fits(boxOf(likely))) return { ...base, status: 'not-measured', reason: 'the picture has light shapes like letters behind it or next to it' };
    }
    return box ? { ...base, status: 'off', frame: job.frames.at(-1), declared: t.box, measured: box } : { ...base, status: 'not-found', frame: job.frames.at(-1), declared: t.box };
  });
}
