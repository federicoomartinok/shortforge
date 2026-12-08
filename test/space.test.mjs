// Animated layers: the same seed and time must give the same pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { drawFrame, layout, safeRect, wordTimes } from '../engine/draw.mjs';
import { count, ease } from '../engine/motion.mjs';
import { fbm, noise, random } from '../engine/noise.mjs';
import { drawGlow, drawPlanet, drawRain, drawStars, planetPlace, planetTexture } from '../engine/space.mjs';

const hash = (data) => createHash('sha256').update(data).digest('hex');

function frame(draw, width = 540, height = 960) {
  const ctx = createCanvas(width, height).getContext('2d');
  ctx.fillStyle = '#070b24';
  ctx.fillRect(0, 0, width, height);
  draw(ctx);
  return hash(ctx.canvas.data());
}

/** Same input twice gives one hash; each changed input gives another. */
function deterministic(draw, base, ...changed) {
  const first = frame((ctx) => draw(ctx, base));
  assert.equal(frame((ctx) => draw(ctx, base)), first);
  assert.notEqual(first, frame(() => {}), 'draws something');
  for (const other of changed) assert.notEqual(frame((ctx) => draw(ctx, other)), first, JSON.stringify(other));
}

test('noise: a seed fixes the values on every machine', () => {
  const next = random(7);
  const values = [next(), next(), noise(1.5, 2.25, 3.75, 7), fbm(0.3, 0.6, 0.9, 7)];
  assert.ok(values.every((v) => v >= 0 && v < 1));
  const again = random(7);
  assert.deepEqual([again(), again(), noise(1.5, 2.25, 3.75, 7), fbm(0.3, 0.6, 0.9, 7)], values);
  assert.notEqual(noise(1.5, 2.25, 3.75, 8), values[2]);
  // Neighbouring points stay close: this is noise, not static.
  assert.ok(Math.abs(noise(1.5, 2.25, 3.75, 7) - noise(1.501, 2.25, 3.75, 7)) < 0.01);
});

test('planet texture depends on seed, style and colors', () => {
  const base = planetTexture({ seed: 1 });
  assert.equal(base.length, 1024 * 512 * 3);
  assert.equal(hash(planetTexture({ seed: 1 })), hash(base));
  for (const other of [{ seed: 2 }, { seed: 1, style: 'continents' }, { seed: 1, colors: ['#000000', '#ffffff'] }]) {
    assert.notEqual(hash(planetTexture(other)), hash(base));
  }
  assert.throws(() => planetTexture({ colors: ['red', '#ffffff'] }), /#rrggbb/);
});

test('glow', () => {
  deterministic((ctx, radius) => drawGlow(ctx, 270, 480, radius, '#e879f9'), 300, 200);
});

test('starfield: parallax moves with time and the opening dive stretches it', () => {
  deterministic((ctx, o) => drawStars(ctx, o.layer, o.time, o.time),
    { layer: { seed: 1 }, time: 1 },
    { layer: { seed: 2 }, time: 1 }, { layer: { seed: 1 }, time: 2 }, { layer: { seed: 1, zoom: 3 }, time: 1 });
});

test('planet rotates, and orbits are drawn around it', () => {
  const planet = { seed: 1, radius: 200, period: 10 };
  deterministic((ctx, o) => drawPlanet(ctx, o.planet, o.orbits, o.time, o.time),
    { planet, orbits: [], time: 1 },
    { planet, orbits: [], time: 2 },
    { planet, orbits: [{ body: 'ring' }], time: 1 },
    { planet, orbits: [{ body: 'moon' }], time: 1 });
});

test('moon orbit advances with time', () => {
  const still = { seed: 1, radius: 150, period: 1e9 };
  deterministic((ctx, time) => drawPlanet(ctx, still, [{ body: 'moon', period: 8 }], time, time), 1, 3);
});

test('planet travels from its starting place and settles', () => {
  const layer = { x: 0.5, y: 0.5, radius: 300, from: { radius: 30 }, seconds: 2 };
  assert.equal(planetPlace(layer, 1080, 1920, 0).radius, 30);
  assert.deepEqual(planetPlace(layer, 1080, 1920, 5), { x: 540, y: 960, radius: 300 });
});

test('rain', () => {
  deterministic((ctx, o) => drawRain(ctx, { seed: o.seed }, o.time), { seed: 1, time: 1 }, { seed: 2, time: 1 }, { seed: 1, time: 1.1 });
});

test('counter climbs to exactly the text of the script', () => {
  assert.equal(count('4,500 mph', 0), '0 mph');
  assert.equal(count('4,500 mph', 0.5), '3,938 mph');
  assert.equal(count('A year: 2.2 days', 0.5), 'A year: 1.9 days');
  for (const text of ['4,500 mph', '63 light-years', '007 things', 'no number']) assert.equal(count(text, 1), text);
  assert.equal(ease(-1), 0);
  assert.equal(ease(2), 1);
});

test('karaoke: every word gets a start time inside its caption', () => {
  const words = wordTimes(['it may rain', 'glass here'], 2, 4).flat();
  assert.deepEqual(words.map((w) => w.word), ['it', 'may', 'rain', 'glass', 'here']);
  assert.equal(words[0].at, 2);
  assert.ok(words.every((w, i) => w.at < 4 && (i === 0 || w.at > words[i - 1].at)));
});

test('animated frames: titles and karaoke are repeatable and change with time', () => {
  const safe = safeRect({ top: 250, right: 180, bottom: 440, left: 60 });
  const measure = createCanvas(8, 8).getContext('2d');
  const title = { ...layout(measure, '4,500 mph', 'text', safe, 170), start: 0, end: 3, enter: 0.35, count: 1, color: '#f472b6' };
  const caption = { ...layout(measure, 'it may rain glass', 'caption', safe), start: 0, end: 3, highlight: '#22d3ee' };
  caption.words = wordTimes(caption.lines, 0, 3);
  const draw = (ctx, time) => drawFrame(ctx, { blocks: [title, caption], time, total: 3, safe });
  const at = (time) => frame((ctx) => draw(ctx, time), 1080, 1920);
  assert.equal(at(0.5), at(0.5));
  assert.notEqual(at(0.5), at(2));
});

test('the demo plan uses the new layers and matches the schema', () => {
  const plan = JSON.parse(readFileSync(new URL('../examples/demo-channel/work/glass-rain/render-plan.json', import.meta.url)));
  const valid = loadValidators()['render-plan'];
  assert.ok(valid(plan), JSON.stringify(valid.errors));
  const used = new Set(plan.scenes.flatMap((s) => s.layers.map((l) => l.type)));
  for (const type of ['stars', 'glow', 'planet', 'orbit', 'rain', 'counter', 'note']) assert.ok(used.has(type), type);
  plan.scenes[0].layers.push({ type: 'planet', atmosphere: 'blue' });
  assert.ok(!valid(plan));
});
