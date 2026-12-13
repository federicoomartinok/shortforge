// A character the font cannot draw stops "check" and "render" before the video.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { renderItem } from '../cli/lib/render.mjs';

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'sf-glyphs-'));
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const original = readFileSync(join(item, 'script.json'), 'utf8');
const plan = readFileSync(join(item, 'render-plan.json'), 'utf8');
after(() => rmSync(project, { recursive: true, force: true }));

// Changes scene s2 and checks the item.
function check(fields, language = 'es') {
  const script = JSON.parse(original);
  Object.assign(script, { language, scenes: script.scenes.map((s) => (s.id === 's2' ? { ...s, ...fields } : s)) });
  writeFileSync(join(item, 'script.json'), JSON.stringify(script));
  return checkWork(project, { id: 'venus-day' });
}
const drawing = ({ errors }) => errors.filter((error) => error.includes('no drawing'));

test('accents, ñ and opening marks are drawn', () => {
  const result = check({ narration: '¿Cuánto tarda? ¡Muchísimo! El año «venusino» es pingüino… — 243° ≈ €1', onScreen: 'ÁÉÍÓÚ Ñ Ü' });
  assert.deepEqual(drawing(result), []);
});

test('a character without a drawing fails, naming its scene, in every text shown', () => {
  // The example draws no footnote or heading: give s2 the layers for them.
  const all = JSON.parse(plan);
  all.scenes[1].layers.push({ type: 'note' }, { type: 'label' });
  writeFileSync(join(item, 'render-plan.json'), JSON.stringify(all));
  for (const field of ['narration', 'onScreen', 'note', 'label']) {
    const [error, ...others] = drawing(check({ [field]: 'Despegue 🚀 ya' }));
    assert.match(error ?? '', new RegExp(`scene s2: the font has no drawing for "🚀" \\(U\\+1F680\\) in ${field}`), field);
    assert.deepEqual(others, []);
  }
  // Marks that only change how a neighbour looks need no drawing of their own.
  assert.deepEqual(drawing(check({ narration: 'Sí ©️ claro\u200d.' })), []);
  writeFileSync(join(item, 'render-plan.json'), plan);
});

test('a text whose layer the plan leaves out is not shown, so it is not judged', () => {
  const without = JSON.parse(plan);
  without.scenes[1].layers = without.scenes[1].layers.filter((l) => l.type !== 'caption');
  writeFileSync(join(item, 'render-plan.json'), JSON.stringify(without));
  assert.deepEqual(drawing(check({ narration: 'Despegue 🚀' })), []);
  writeFileSync(join(item, 'render-plan.json'), plan);
});

test('before the first render, the layers a scene will be given decide', () => {
  rmSync(join(item, 'render-plan.json'));
  assert.deepEqual(drawing(check({ note: '🚀', label: '🚀' })), []);
  assert.equal(drawing(check({ narration: '🚀', onScreen: '🚀' })).length, 2);
  writeFileSync(join(item, 'render-plan.json'), plan);
});

test('a script that joins its letters is a separate note, which blocks nothing by itself', () => {
  for (const narration of ['مرحبا', 'नमस्ते']) {
    const { errors, notes } = check({ narration });
    assert.match(notes.join('\n'), /scene s2 has a writing that joins its letters/);
    assert.doesNotMatch(errors.join('\n'), /joins/);
  }
  assert.doesNotMatch(check({ narration: 'Ñandú' }).notes.join('\n'), /joins/);
});

test('render refuses before making anything', async () => {
  check({ onScreen: '🚀' });
  await assert.rejects(renderItem(project, 'venus-day', { tts: 'silent' }), /scene s2: the font has no drawing for "🚀"/);
  assert.equal(existsSync(join(item, 'out', 'video.mp4')), false);
});
