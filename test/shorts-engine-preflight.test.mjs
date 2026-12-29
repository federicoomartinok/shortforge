// "check" refuses what "render" would refuse later, before there is a voice:
// an anchor the engine cannot read and a region that leaves the safe area.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preflight } from '../cli/lib/preflight.mjs';

const temp = mkdtempSync(join(tmpdir(), 'sf-preflight-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const root = join(temp, 'project');
const item = join(root, 'work', 'leaf');
mkdirSync(join(item, 'assets'), { recursive: true });

const asset = 'work/leaf/assets/p.png';
writeFileSync(join(root, asset), createCanvas(1080, 1920).toBuffer('image/png'));
writeFileSync(join(root, `${asset}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ id: 'dense', narration: 'It takes 90 days to grow.', visual: 'v' }] });
const planned = (...shots) => save('render-plan.json', {
  id: 'leaf', width: 1080, height: 1920, fps: 30, engine: 'shorts-engine', voice: { provider: 'file' },
  scenes: [{ scene: 'dense', seconds: 3, layers: [{ type: 'background' }, ...shots, { type: 'caption' }] }],
});
const picture = (more) => ({ type: 'image', asset, fit: 'fill', ...more });
const middle = { center: { x: 0.5, y: 0.5 } };
const region = (width) => picture({ protect: { x: 0.1667, y: 0.15, width, height: 0.25 } });

test('an anchor on a number is refused with its field and what to write', async () => {
  planned(picture(middle), picture({ ...middle, at: '@90' }));
  const { errors } = await preflight(root);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /^work\/leaf\/render-plan\.json: scene dense, layer image: ANCLA_INVALIDA: /);
  assert.match(errors[0], /Field scenes\[0\]\.layers\[2\]\.at — .* It says "@90": write "@'90'"\.$/);
  assert.doesNotMatch(errors[0], /escenas|parametros/);
  planned(picture(middle), picture({ ...middle, at: "@'90'" }));
  assert.deepEqual(await preflight(root), { errors: [], notes: [] });
});

test('a region under a pixel too wide is refused with the width the engine takes', async () => {
  planned(region(0.6667)); // 0.1667 + 0.6667 of 1080 is 900.07, and the margin is at 900
  const { errors } = await preflight(root);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /layer image \(work\/leaf\/assets\/p\.png\): REGION_FUERA: .* In render-plan\.json: scenes\[0\]\.layers\[1\]\.protect\. It is too wide: the engine takes it with "width": 0\.6666\.$/);
  planned(region(0.6666));
  assert.deepEqual(await preflight(root), { errors: [], notes: [] });
});

test('"shortforge check" says it and fails', () => {
  planned(region(0.6667));
  const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
  assert.throws(() => execFileSync(process.execPath, [cli, 'check', '--dir', root], { encoding: 'utf8', stdio: 'pipe' }),
    (error) => error.status === 1 && /REGION_FUERA/.test(error.stdout));
});

test('without the engine, "check" says it could not ask and adds no error', async () => {
  planned(region(0.6667));
  const load = async () => { throw Object.assign(new Error('none'), { code: 'ERR_MODULE_NOT_FOUND' }); };
  const { errors, notes } = await preflight(root, { load });
  assert.deepEqual(errors, []);
  assert.match(notes[0], /could not be asked .*shorts-engine is not installed/);
});
