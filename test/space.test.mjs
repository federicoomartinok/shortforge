// Space layers: the same plan and time must give the same pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { drawFrame, layout, safeRect } from '../engine/draw.mjs';
import { ease } from '../engine/motion.mjs';
import { drawOrbit, drawPlanet, drawStars, place } from '../engine/space.mjs';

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

test('dots depend only on the seed', () => {
  deterministic((ctx, seed) => drawStars(ctx, { seed }), 1, 2);
});

test('planet: color and size change it, and bad colors are refused', () => {
  deterministic((ctx, layer) => drawPlanet(ctx, layer, 0), { radius: 150 }, { radius: 160 }, { radius: 150, color: '#f472b6' });
  assert.throws(() => frame((ctx) => drawPlanet(ctx, { color: 'blue' }, 0)), /#rrggbb/);
});

test('orbit: the dot moves and comes back after one period', () => {
  const draw = (time) => (ctx) => drawOrbit(ctx, { radius: 200, period: 4 }, time);
  deterministic((ctx, time) => draw(time)(ctx), 1, 2);
  assert.equal(frame(draw(5)), frame(draw(1)));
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
  const title = { ...layout(measure, '5,400 mph', 'text', safe), start: 0, end: 3, fade: 0.7 };
  const at = (time) => frame((ctx) => drawFrame(ctx, { blocks: [title], layers: [{ type: 'stars' }], time, total: 3, safe }), 1080, 1920);
  assert.equal(at(1), at(2));
  assert.notEqual(at(0.2), at(1));
});

test('the demo plan matches the schema', () => {
  const plan = JSON.parse(readFileSync(new URL('../examples/demo-channel/work/glass-rain/render-plan.json', import.meta.url)));
  const valid = loadValidators()['render-plan'];
  assert.ok(valid(plan), JSON.stringify(valid.errors));
  const used = new Set(plan.scenes.flatMap((s) => s.layers.map((l) => l.type)));
  for (const type of ['stars', 'planet', 'orbit', 'note']) assert.ok(used.has(type), type);
  plan.scenes[0].layers.push({ type: 'rain' });
  assert.ok(!valid(plan));
});
