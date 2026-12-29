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
import * as engine from 'shorts-engine';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { preflight } from '../cli/lib/preflight.mjs';
import { locate, translate } from '../cli/lib/shorts-engine.mjs';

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

const narrate = (narration) => save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ id: 'dense', narration, visual: 'v' }] });
const usual = 'It takes 90 days to grow.';

test('a text over a region is a note, as a real voice may break the captions elsewhere', async (t) => {
  const narration = 'came grew slowly grew tree snow; it old near us grew why.';
  narrate(narration);
  t.after(() => narrate(usual));
  planned(picture({ protect: { x: 0.158, y: 0.563, width: 0.05, height: 0.05 } }));
  const { errors, notes } = await preflight(root);
  assert.deepEqual(errors, []);
  assert.equal(notes.length, 1, notes.join('\n'));
  assert.match(notes[0], /REGION_TAPADA: .* This depends on how long the words of the real voice last, so "render" may take it\.$/);
  // At a slower voice the engine itself takes the same plan.
  const layers = [{ type: 'image', asset, fit: 'fill', protect: { x: 0.158, y: 0.563, width: 0.05, height: 0.05 } }, { type: 'caption' }];
  const script = { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ id: 'dense', narration, visual: 'v' }] };
  const asked = translate({ id: 'leaf', script, layers: [layers], fps: 30, lufs: -14, voice: 'file', safeArea: { top: 220, right: 180, bottom: 400, left: 60 } });
  const words = { 'scene-1': narration.split(' ').map((palabra, k) => ({ palabra, inicio: k * 15360, fin: k * 15360 + 13824 })) };
  await engine.chequear(asked.request, { palabras: words, imagenes: locate(asked, root, 'leaf').pictures });
});

test('no size is offered for a picture that moves', async (t) => {
  // Long enough for the zoom to take the region past the margin.
  narrate('A small seed sleeps under the snow all winter and wakes when the warm rain comes back to the forest.');
  t.after(() => narrate(usual));
  planned(picture({ protect: { x: 0.1, y: 0.18, width: 0.72, height: 0.25 }, move: { type: 'in', speed: 2 } }));
  const { errors } = await preflight(root);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /REGION_FUERA: .*scenes\[0\]\.layers\[1\]\.protect\.$/);
});

test('a file used twice names the "protect" that is meant, or no field at all', async () => {
  const other = { type: 'image', asset: 'work/leaf/assets/q.png', fit: 'fill', ...middle };
  writeFileSync(join(root, other.asset), createCanvas(1080, 1920).toBuffer('image/png'));
  writeFileSync(join(root, `${other.asset}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  planned(picture(middle), other, region(0.6667));
  const [third] = (await preflight(root)).errors;
  assert.match(third, /REGION_FUERA: .* scenes\[0\]\.layers\[3\]\.protect\. It is too wide: /);
  planned(region(0.6), other, region(0.6667));
  const [either] = (await preflight(root)).errors;
  assert.match(either, /REGION_FUERA: /);
  assert.doesNotMatch(either, /layers\[|too wide/);
});

test('with a clip, a line says the wait may be long', async () => {
  const clip = 'work/leaf/assets/c.mp4';
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30:d=4', '-pix_fmt', 'yuv420p', join(root, clip)]);
  writeFileSync(join(root, `${clip}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  const said = [];
  planned(picture(middle));
  await preflight(root, { say: (line) => said.push(line) });
  assert.deepEqual(said, []);
  planned({ type: 'clip', asset: clip, fit: 'fill' });
  assert.deepEqual(await preflight(root, { say: (line) => said.push(line) }), { errors: [], notes: [] });
  assert.match(said.join('\n'), /^work\/leaf: .*reads every clip/);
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
