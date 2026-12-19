// Space layers: the same plan and time must give the same pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { drawFrame, layout, safeRect } from '../engine/draw.mjs';
import { ease } from '../engine/motion.mjs';
import { drawLogo, drawNebula, drawOrbit, drawPlanet, drawStars, place } from '../engine/space.mjs';

function frame(draw, width = 540, height = 960) {
  const ctx = createCanvas(width, height).getContext('2d');
  ctx.fillStyle = '#080b16';
  ctx.fillRect(0, 0, width, height);
  draw(ctx);
  return createHash('sha256').update(ctx.canvas.data()).digest('hex');
}

/** Same input twice gives one hash; each changed input gives another. */
function deterministic(draw, base, ...changed) {
  const first = frame((ctx) => draw(ctx, base));
  assert.equal(frame((ctx) => draw(ctx, base)), first);
  assert.notEqual(first, frame(() => {}), 'draws something');
  for (const other of changed) assert.notEqual(frame((ctx) => draw(ctx, other)), first, JSON.stringify(other));
}

test('stars follow the seed and twinkle with time', () => {
  deterministic((ctx, o) => drawStars(ctx, { seed: o.seed }, o.time), { seed: 1, time: 0 }, { seed: 2, time: 0 }, { seed: 1, time: 1 });
});

test('nebula', () => {
  deterministic((ctx, strength) => drawNebula(ctx, { strength }), 0.2, 0.1);
});

test('logo draws itself and then holds', () => {
  deterministic((ctx, time) => drawLogo(ctx, {}, time), 0.5, 1);
  assert.equal(frame((ctx) => drawLogo(ctx, {}, 2)), frame((ctx) => drawLogo(ctx, {}, 3)));
});

test('camera moves the space layers over the video', () => {
  const safe = safeRect({ top: 250, right: 180, bottom: 440, left: 60 });
  const at = (time, layers) => frame((ctx) => drawFrame(ctx, { layers, blocks: [], time, local: 0, total: 10, safe }), 1080, 1920);
  const still = [{ type: 'nebula', x: 0.2 }];
  assert.equal(at(1, still), at(8, still));
  assert.notEqual(at(1, [{ type: 'camera' }, ...still]), at(8, [{ type: 'camera' }, ...still]));
});

test('planet: color and size change it, and bad colors are refused', () => {
  deterministic((ctx, layer) => drawPlanet(ctx, layer, 0), { radius: 150 }, { radius: 160 }, { radius: 150, color: '#f472b6' });
  assert.throws(() => frame((ctx) => drawPlanet(ctx, { color: 'blue' }, 0)), /#rrggbb/);
});

test('planet: bands follow the seed, turn with time and come back after one period', () => {
  const draw = (o) => (ctx) => drawPlanet(ctx, { radius: 200, period: 8, ...o.layer }, 0, o.time);
  deterministic((ctx, o) => draw(o)(ctx), { layer: { seed: 1 }, time: 1 },
    { layer: { seed: 2 }, time: 1 },
    { layer: { seed: 1 }, time: 2 },
    { layer: { seed: 1, storm: true }, time: 1 },
    { layer: { seed: 1, colors: ['#ffffff'] }, time: 1 });
  assert.equal(frame(draw({ layer: {}, time: 9 })), frame(draw({ layer: {}, time: 1 })));
});

test('orbit: the dot moves and comes back after one period', () => {
  const draw = (time) => (ctx) => drawOrbit(ctx, { radius: 200, period: 4 }, time);
  deterministic((ctx, time) => draw(time)(ctx), 1, 2);
  // Once the trail is full length, one lap later looks the same.
  assert.equal(frame(draw(9)), frame(draw(5)));
});

test('a move eases from its starting place and settles', () => {
  const layer = { x: 0.5, y: 0.5, radius: 300, from: { radius: 100 }, seconds: 2 };
  assert.equal(place(layer, 1080, 1920, 0).radius, 100);
  assert.equal(place(layer, 1080, 1920, 1).radius, 200);
  assert.deepEqual(place(layer, 1080, 1920, 5), { x: 540, y: 960, radius: 300 });
  assert.deepEqual([ease(-1), ease(0.5), ease(2)], [0, 0.5, 1]);
});

test('text fades in, and a plain caption is a single line', () => {
  const safe = safeRect({ top: 250, right: 180, bottom: 440, left: 60 });
  const measure = createCanvas(8, 8).getContext('2d');
  const caption = layout(measure, 'It may rain glass here, sideways.', 'caption', safe, { look: 'line' });
  assert.equal(caption.lines.length, 1);
  const title = { ...layout(measure, '5,400 mph', 'text', safe), start: 0, end: 3, fade: 0.7, delay: 0.1, rule: true };
  const at = (time) => frame((ctx) => drawFrame(ctx, { blocks: [title], layers: [{ type: 'nebula' }], time, total: 3, safe }), 1080, 1920);
  assert.equal(at(1.5), at(2));
  assert.notEqual(at(0.2), at(1));
});

test('the demo plan matches the schema', () => {
  const plan = JSON.parse(readFileSync(new URL('../examples/demo-channel/work/glass-rain/render-plan.json', import.meta.url)));
  const valid = loadValidators()['render-plan'];
  assert.ok(valid(plan), JSON.stringify(valid.errors));
  const used = new Set(plan.scenes.flatMap((s) => s.layers.map((l) => l.type)));
  for (const type of ['stars', 'nebula', 'planet', 'orbit', 'logo', 'camera', 'label', 'note']) assert.ok(used.has(type), type);
  plan.scenes[0].layers.push({ type: 'rain' });
  assert.ok(!valid(plan));
});
