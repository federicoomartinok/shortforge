// Credits and captions keep a minimum size relative to the frame height, so they
// stay legible when the video is shown small (a README GIF is ~300 px wide).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { HEIGHT, MIN_TEXT } from '../engine/draw.mjs';
import { needsFfmpeg } from '../scripts/needs-ffmpeg.mjs';

test('credits and captions are drawn at 2% of the frame height or more, and check refuses less', needsFfmpeg, async (t) => {
  assert.equal(MIN_TEXT, Math.round(HEIGHT * 0.02));
  const project = mkdtempSync(join(tmpdir(), 'sf-mintext-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  cpSync(fileURLToPath(new URL('../examples/demo-channel', import.meta.url)), project, { recursive: true, filter: (path) => !/[\/](out|qa-input)$/.test(path) });
  const file = join(project, 'work', 'glass-rain', 'out', 'textBoxes.json');
  const boxes = () => JSON.parse(readFileSync(file, 'utf8'));

  await renderItem(project, 'glass-rain', { tts: 'silent' });
  assert.deepEqual(checkWork(project).errors, []);
  const original = boxes();
  const small = original.boxes.filter((b) => b.kind === 'note' || b.kind === 'caption');
  assert.ok(small.some((b) => b.kind === 'note') && small.some((b) => b.kind === 'caption'));
  for (const box of small) assert.ok(box.size >= MIN_TEXT, `${box.kind} "${box.text}" is ${box.size}px`);

  for (const kind of ['note', 'caption']) {
    const shrunk = { ...original, boxes: original.boxes.map((b) => (b.kind === kind ? { ...b, size: MIN_TEXT - 1 } : b)) };
    writeFileSync(file, JSON.stringify(shrunk));
    assert.match(checkWork(project).errors.join('\n'), new RegExp(`${kind} ".*" is ${MIN_TEXT - 1}px, under the minimum`));
  }

  // A render that does not say how big its text is cannot be verified.
  const unknown = { ...original, boxes: original.boxes.map(({ size, ...b }) => b) };
  writeFileSync(file, JSON.stringify(unknown));
  assert.match(checkWork(project).errors.join('\n'), /of unknown size/);
});
