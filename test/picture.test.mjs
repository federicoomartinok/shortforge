// A picture fills the frame, whole, and the text over it stays readable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawFrame, HEIGHT, layout, safeRect, WIDTH } from '../engine/draw.mjs';
import { render, timeline } from '../engine/index.mjs';

const safe = safeRect({ top: 220, right: 180, bottom: 400, left: 60 });
const WHITE = [255, 255, 255];

// A white picture with a red mark in each corner, to see that none is cut off.
function picture(width, height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ff0000';
  for (const [x, y] of [[0, 0], [width - 60, 0], [0, height - 60], [width - 60, height - 60]]) ctx.fillRect(x, y, 60, 60);
  return canvas;
}

function frame(shot) {
  const ctx = createCanvas(WIDTH, HEIGHT).getContext('2d');
  drawFrame(ctx, { color: '#000080', blocks: [], time: 0, total: 1, safe, ...shot });
  return (x, y) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
}

for (const [name, width, height] of [['square', 1000, 1000], ['wide', 1600, 900], ['tall', 900, 1600], ['taller than the frame', 500, 2000]]) {
  test(`a ${name} picture is as large as the frame takes, with every corner in it`, () => {
    const at = frame({ image: picture(width, height) });
    const scale = Math.min(1032 / width, 1872 / height);
    const [w, h] = [width * scale, height * scale];
    const [left, top] = [(WIDTH - w) / 2, (HEIGHT - h) / 2];
    assert.ok(Math.abs(w - 1032) < 1 || Math.abs(h - 1872) < 1, `${w}x${h}`);
    for (const [x, y] of [[left + 8, top + 8], [left + w - 8, top + 8], [left + 8, top + h - 8], [left + w - 8, top + h - 8]]) {
      assert.deepEqual(at(Math.round(x), Math.round(y)), [255, 0, 0], `corner at ${Math.round(x)},${Math.round(y)}`);
    }
    assert.deepEqual(at(WIDTH / 2, HEIGHT / 2), WHITE);
  });
}

test('text over a picture gets a dark plate, and no plate without one', () => {
  const measure = createCanvas(8, 8).getContext('2d');
  const block = { ...layout(measure, 'Title', 'text', safe), fade: 0, delay: 0 };
  // Just left of the words, inside the plate.
  const [x, y] = [block.x - 12, block.y + Math.round(block.height / 2)];
  const image = picture(1000, 1600);
  const [plated] = frame({ image, blocks: [{ ...block, plate: true }] })(x, y);
  assert.ok(plated < 130, `${plated}`);
  assert.deepEqual(frame({ image, blocks: [{ ...block, plate: false }] })(x, y), WHITE);
});

test('a wide text over a picture keeps its plate inside the safe area', () => {
  const measure = createCanvas(8, 8).getContext('2d');
  // Too long for the width that centers with the picture: it uses the whole safe area.
  const wide = 'Extraordinary deep water creatures everywhere gather beneath the frozen surface and wait for a signal that nobody ever sent from below';
  const block = { ...layout(measure, wide, 'text', safe), plate: true, fade: 0, delay: 0 };
  // As timeline centers a picture's text on the frame, a wide one lands on the safe edge.
  block.x = Math.max(safe.x, Math.min(Math.round((WIDTH - block.width) / 2), safe.x + safe.width - block.width));
  assert.equal(block.x + block.width, safe.x + safe.width, 'the wide text reaches the right edge of the safe area');
  const at = frame({ image: picture(1000, 1600), blocks: [block] });
  const y = block.y + Math.round(block.height / 2);
  // Inside the plate, just left of the words: still dark.
  assert.ok(at(block.x - 12, y)[0] < 130, `${at(block.x - 12, y)}`);
  // Past the safe edge, where the plate used to run: the picture, clean.
  assert.deepEqual(at(safe.x + safe.width + 12, y), WHITE, 'the plate stops at the safe area');
});

test('a caption with plate: false over a picture gets no plate, the others keep theirs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-plate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets/a.png'), await picture(400, 400).encode('png'));
  writeFileSync(join(dir, 'assets/a.png.license.json'), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  const plan = {
    id: 'p', width: WIDTH, height: HEIGHT, fps: 30, voice: { provider: 'silent' },
    scenes: [
      { scene: 's1', seconds: 1, layers: [{ type: 'image', asset: 'assets/a.png' }, { type: 'text' }, { type: 'caption' }] },
      { scene: 's2', seconds: 1, layers: [{ type: 'image', asset: 'assets/a.png' }, { type: 'caption', plate: false }] },
    ],
  };
  const script = {
    id: 'p', language: 'en',
    scenes: [
      { id: 's1', onScreen: 'A title', narration: 'Short words here.' },
      { id: 's2', narration: 'A clean line now.' },
    ],
  };
  const { scenes } = await timeline(plan, { script, safeArea: { top: 220, right: 180, bottom: 400, left: 60 }, projectDir: dir, workDir: dir });
  const plates = (scene) => scene.blocks.map((b) => [b.kind, b.plate]);
  assert.deepEqual(plates(scenes[0]), [['text', true], ['caption', true]], 'the defaults over a picture keep the plate');
  assert.deepEqual(plates(scenes[1]), [['caption', false]], 'plate: false stays off');
});

test('long texts over a picture are centered with it, not only short ones', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-picture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'a.png'), await picture(400, 400).encode('png'));
  writeFileSync(join(dir, 'assets', 'a.png.license.json'), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  const plan = { id: 'c', width: WIDTH, height: HEIGHT, fps: 30, voice: { provider: 'silent' }, scenes: [{ scene: 's1', seconds: 1, layers: [{ type: 'image', asset: 'assets/a.png' }, { type: 'text' }, { type: 'caption' }] }] };
  const script = { id: 'c', language: 'en', scenes: [{ id: 's1', onScreen: 'Extraordinary deep water creatures everywhere', narration: 'Extraordinarily uncharacteristic bioluminescent phenomena.' }] };
  const { textBoxes } = await render(plan, { script, safeArea: { top: 220, right: 180, bottom: 400, left: 60 }, projectDir: dir, workDir: dir });
  for (const box of JSON.parse(readFileSync(textBoxes, 'utf8')).boxes) {
    assert.ok(Math.abs(box.x + box.width / 2 - WIDTH / 2) <= 1, `${box.kind} "${box.text}": ${box.width} wide at ${box.x}`);
  }
});
