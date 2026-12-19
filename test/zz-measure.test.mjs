// Temporary: what one heavy frame costs to draw on CI. Reverted after one run.
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { drawFrame, HEIGHT, safeRect, WIDTH } from '../engine/draw.mjs';
import { timeline } from '../engine/index.mjs';

test('draw time of a heavy frame', async () => {
  const layers = [
    { type: 'background' },
    ...[0.2, 0.5, 0.8].map((x) => ({ type: 'nebula', x, radius: 1500, strength: 0.3 })),
    { type: 'stars', count: 200 },
    { type: 'planet', radius: 1500, storm: true },
    { type: 'orbit', radius: 700 },
    { type: 'logo', radius: 400 },
    { type: 'text' }, { type: 'label' }, { type: 'note' }, { type: 'caption' },
  ];
  const words = 'A long line of words that fills the frame and needs wrapping more than once';
  const script = { scenes: [{ id: 's1', narration: words, onScreen: words, label: 'label', note: 'a footnote' }] };
  const { scenes, safe } = await timeline({ scenes: [{ scene: 's1', seconds: 4, layers }] },
    { script, safeArea: { top: 220, right: 180, bottom: 400, left: 60 }, projectDir: '.', workDir: '.' });
  const picture = createCanvas(4096, 4096);
  picture.getContext('2d').fillRect(0, 0, 4096, 2000);
  const ctx = createCanvas(WIDTH, HEIGHT).getContext('2d');
  for (const [name, image] of [['space', undefined], ['space and a 4096 px picture', picture]]) {
    const times = [];
    for (let i = 0; i < 40; i += 1) {
      const from = performance.now();
      drawFrame(ctx, { layers, image, blocks: scenes[0].blocks.filter((b) => b.kind !== 'caption' || b.start === 0), time: i / 30, total: 4, safe: safe ?? safeRect({ top: 220, right: 180, bottom: 400, left: 60 }) });
      Buffer.from(ctx.canvas.data());
      times.push(performance.now() - from);
    }
    console.log(`DRAW ${process.platform} ${name}: mean ${(times.reduce((a, b) => a + b) / times.length).toFixed(0)} ms, max ${Math.max(...times).toFixed(0)} ms`);
  }
});
