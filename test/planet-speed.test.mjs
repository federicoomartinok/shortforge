// What a planet costs to draw: no blur on a very small one, nothing at all outside the frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { drawFrame, safeRect } from '../engine/draw.mjs';
import { drawPlanet } from '../engine/space.mjs';

const SKY = '#0b1330';
const canvas = () => {
  const ctx = createCanvas(1080, 1920).getContext('2d');
  ctx.fillStyle = SKY;
  ctx.fillRect(0, 0, 1080, 1920);
  return ctx;
};

test('a very small planet sets no blur, a normal one does', () => {
  const blurs = (radius) => {
    const ctx = canvas();
    const set = [];
    Object.defineProperty(ctx, 'filter', { set: (value) => set.push(value), get: () => 'none' });
    drawPlanet(ctx, { radius, storm: true }, 0, 0);
    return set.filter((value) => value !== 'none');
  };
  assert.deepEqual(blurs(8), []);
  assert.deepEqual(blurs(23.9), []);
  assert.ok(blurs(24).length > 0);
  assert.ok(blurs(280).length > 0);
});

test('a planet outside the frame with a bad color, in either setting, fails at once', () => {
  for (const bad of [{ color: 'blue' }, { colors: ['#ffffff', 'blue'] }]) {
    assert.throws(() => drawPlanet(canvas(), { radius: 100, x: -0.5, ...bad }, 0), /colors must look like #rrggbb, not "blue"/, JSON.stringify(bad));
  }
});

test('a planet entirely outside the frame is not drawn, and one that reaches it is', () => {
  const calls = (layer) => {
    const ctx = canvas();
    let count = 0;
    for (const name of ['arc', 'fill', 'stroke']) {
      const real = ctx[name].bind(ctx);
      ctx[name] = (...args) => {
        count += 1;
        return real(...args);
      };
    }
    drawPlanet(ctx, layer, 0);
    return count;
  };
  // Beyond each edge; then close enough for the atmosphere to reach the frame.
  for (const away of [{ x: -0.5 }, { x: 1.5 }, { y: -0.5 }, { y: 1.5 }]) assert.equal(calls({ radius: 100, ...away }), 0, JSON.stringify(away));
  for (const near of [{ x: -110 / 1080 }, { x: 1 + 110 / 1080 }, { y: -110 / 1920 }, { y: 1 + 110 / 1920 }]) {
    assert.ok(calls({ radius: 100, ...near }) > 0, JSON.stringify(near));
  }
  // A move is judged where the planet is now, not where it starts or ends.
  assert.equal(calls({ radius: 100, x: 0.5, from: { x: -0.5 } }), 0);

  // The camera counts: pulled back over the whole video, it brings this one in.
  const safe = safeRect({ top: 250, right: 180, bottom: 440, left: 60 });
  const frame = (layers) => {
    const ctx = canvas();
    drawFrame(ctx, { color: SKY, layers, blocks: [], time: 10, local: 0, total: 10, safe });
    return Buffer.from(ctx.canvas.data());
  };
  const camera = { type: 'camera', zoom: -0.5 };
  const beside = { type: 'planet', x: 1.3, radius: 100 };
  assert.ok(!frame([camera, beside]).equals(frame([camera, { ...beside, x: 5 }])));
  // A scene whose only planet is outside keeps its plain sky, without the default motif.
  assert.ok(frame([{ ...beside, x: 5 }]).equals(Buffer.from(canvas().canvas.data())));
});
