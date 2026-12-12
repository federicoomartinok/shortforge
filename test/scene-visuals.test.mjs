import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init } from '../cli/lib/init.mjs';
import { checkWork } from '../cli/lib/check.mjs';

test('a new project can check the script skill plan with a licensed image or just engine layers', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sf-visuals-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  init(root);
  const skill = (name) => join(root, '.agents/skills', name, 'SKILL.md');
  assert.match(readFileSync(skill('produce-video'), 'utf8'), /Never ask for images to proceed/);
  assert.match(readFileSync(skill('script'), 'utf8'), /draw the scene and continue without asking for files/);
  const example = (path) => {
    const block = readFileSync(path, 'utf8').match(/```json\s+([\s\S]*?)```/);
    assert.ok(block, `missing JSON example in ${path}`);
    return JSON.parse(block[1]);
  };
  const plan = example(skill('script'));
  const item = join(root, 'work', plan.id);
  mkdirSync(join(item, 'assets'), { recursive: true });
  const save = (path, data) => writeFileSync(path, JSON.stringify(data));
  save(join(item, 'state.json'), { id: plan.id, step: 'idea', owner: null, blocked: null, updatedAt: '2026-12-12T00:00:00Z' });
  const check = () => {
    save(join(item, 'render-plan.json'), plan);
    return checkWork(root).errors;
  };
  const [photo, drawing] = plan.scenes;
  assert.ok(photo.layers.some((layer) => layer.type === 'note'));
  const { asset } = photo.layers.find((layer) => layer.type === 'image');
  assert.equal(join(root, asset), join(item, 'assets', 'leaf.png'));
  assert.match(check().join('\n'), /no license file/);
  const license = example(new URL('../docs/render-plan.md', import.meta.url));
  assert.ok(license.author);
  save(join(root, asset + '.license.json'), license);
  assert.deepEqual(check(), []);
  rmSync(join(root, asset + '.license.json'));
  photo.layers = drawing.layers;
  assert.ok(photo.layers.some((layer) => layer.type === 'text'));
  assert.deepEqual(check(), []);
});
