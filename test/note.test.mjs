// A footnote is script text: it is cited, hashed and checked like any other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { needsFfmpeg } from '../scripts/needs-ffmpeg.mjs';

test('note: rendered below the captions, verified, and numbers in it need a fact', needsFfmpeg, async (t) => {
  const project = mkdtempSync(join(tmpdir(), 'sf-note-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  cpSync(fileURLToPath(new URL('../examples/demo-channel', import.meta.url)), project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  const item = join(project, 'work', 'glass-rain');
  const json = (path) => JSON.parse(readFileSync(join(item, path), 'utf8'));
  const save = (path, data) => writeFileSync(join(item, path), JSON.stringify(data));

  await renderItem(project, 'glass-rain', { tts: 'silent' });
  assert.deepEqual(checkWork(project).errors, []);
  const boxes = json('out/textBoxes.json');
  const note = boxes.boxes.find((b) => b.scene === 's1' && b.kind === 'note');
  assert.match(note.text, /Artist's impression/);
  const label = boxes.boxes.find((b) => b.scene === 's1' && b.kind === 'label');
  const figure = boxes.boxes.find((b) => b.scene === 's1' && b.kind === 'text');
  assert.ok(label.y + label.height <= figure.y);
  for (const caption of boxes.boxes.filter((b) => b.scene === 's1' && b.kind === 'caption')) {
    assert.ok(caption.y + caption.height <= note.y);
  }

  save('out/textBoxes.json', { ...boxes, boxes: boxes.boxes.filter((b) => b.kind !== 'note') });
  assert.match(checkWork(project).errors.join(), /the note shown does not match/);
  save('out/textBoxes.json', boxes);

  const script = json('script.json');
  script.scenes[3].label = 'TOP 7';
  save('script.json', script);
  const errors = checkWork(project).errors.join('\n');
  assert.match(errors, /changed since this render/);
  assert.match(errors, /scene s4 states a number without citing/);
});
