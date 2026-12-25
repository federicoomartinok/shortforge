// The example the skills send to, examples/demo-channel/work/tall-tree, drawn and
// rendered as it is: what people and agents copy has to work.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { drawTallTree } from '../scripts/tall-tree-media.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-example-'));
after(() => rmSync(root, { recursive: true, force: true }));
const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const planOf = (dir) => JSON.parse(readFileSync(join(dir, 'work', 'tall-tree', 'render-plan.json'), 'utf8'));

test('the example has every part it is there to show', () => {
  const { engine, music, scenes } = planOf(example);
  const layers = scenes.flatMap((s) => s.layers);
  const count = (type) => layers.filter((l) => l.type === type).length;
  assert.equal(engine, 'shorts-engine');
  assert.ok(music && scenes.some((s) => s.pauseAfter), 'music and a pause');
  assert.ok(layers.every((l) => l.type !== 'image' || l.move), 'every picture moves');
  assert.ok(count('image') >= 2 && layers.some((l) => l.protect) && layers.some((l) => l.highlight));
  for (const type of ['clip', 'number', 'label', 'text', 'note', 'caption']) assert.ok(count(type), type);
});

test('the example renders as it is, and passes the checks', async () => {
  cpSync(example, root, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$|\.(png|mp4|wav)$/.test(path) });
  drawTallTree(root);
  const { mp4, cover } = await renderItem(root, 'tall-tree', {});
  // Those are about pictures that move slowly, which the skill explains, and the FFmpeg of this computer.
  const { warnings } = JSON.parse(readFileSync(join(root, 'work/tall-tree/out/render-log.json'), 'utf8'));
  assert.deepEqual(warnings.filter((w) => !/ORDEN_SIN_VERIFICAR|VERSION_NO_PROBADA/.test(w.code)), []);
  assert.deepEqual(planOf(root), planOf(example), 'the plan in the repository has the times of its render');
  const { errors, notes } = checkWork(root, { id: 'tall-tree' });
  assert.deepEqual([errors, notes.filter((line) => /stays still/.test(line))], [[], []]);
  prepareQa(root, 'tall-tree');

  // The cover has the title: its highlighted word, in that color, where titles go.
  const front = createCanvas(1080, 1920).getContext('2d');
  front.drawImage(await loadImage(readFileSync(cover)), 0, 0);
  const { data } = front.getImageData(0, 220, 1080, 400);
  const blue = Array.from({ length: data.length / 4 }, (_, i) => data.subarray(i * 4, i * 4 + 3)).filter(([r, g, b]) => Math.abs(r - 0x4c) + Math.abs(g - 0xc9) + Math.abs(b - 0xff) < 40).length;
  assert.ok(blue > 3000, `${blue} pixels of the title's color on the cover`);

  // One point of each picture that no text covers, when it is on.
  const colorAt = async (seconds, x, y) => {
    const still = join(root, 'still.png');
    ffmpeg(['-y', '-ss', String(seconds), '-i', mp4, '-frames:v', '1', still]);
    const ctx = createCanvas(1080, 1920).getContext('2d');
    ctx.drawImage(await loadImage(readFileSync(still)), 0, 0);
    return [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
  };
  const [r1, , b1] = await colorAt(0.4, 1000, 60);
  assert.ok(b1 > r1 + 30, `sky: ${r1}, ${b1}`);
  const [r2, , b2] = await colorAt(3.4, 1000, 960);
  assert.ok(r2 > b2 + 30, `wood: ${r2}, ${b2}`);
  const [r3, , b3] = await colorAt(5, 540, 900);
  assert.ok(r3 > b3 + 60, `bark: ${r3}, ${b3}`);
  const [r4, , b4] = await colorAt(9.8, 1000, 60);
  assert.ok(b4 > r4 + 30, `sky again: ${r4}, ${b4}`);
});
