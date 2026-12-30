// What a first video got stuck on: pictures checked before the voice, where files
// go, captions over a picture shown whole, and a picture that stays still.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as real from 'shorts-engine';
import { checkWork } from '../cli/lib/check.mjs';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { checkShots, describe, locate, sourceHash, translate } from '../cli/lib/shorts-engine.mjs';
import { loadStyle } from '../cli/lib/style.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

const temp = mkdtempSync(join(tmpdir(), 'sf-shots-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const root = join(temp, 'project');
const item = join(root, 'work', 'leaf');
const doc = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
const put = (file, bytes) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  writeFileSync(`${file}.license.json`, JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
};
const drawn = (width, height) => {
  const asset = `work/leaf/assets/${width}x${height}.png`;
  if (!existsSync(join(root, asset))) put(join(root, asset), createCanvas(width, height).toBuffer('image/png'));
  return asset;
};
const image = (width, height, more) => ({ type: 'image', asset: drawn(width, height), ...more });
const scene = { id: 's1', narration: 'Seeds sleep until spring.', onScreen: 'Seeds sleep', visual: 'v' };
const texts = [{ type: 'text' }, { type: 'caption' }];
const script = { id: 'leaf', title: 'Leaf', language: 'en', scenes: [scene] };
const ask = (shots, more) => translate({
  id: 'leaf', script, layers: [[...shots, ...texts]], fps: 30, lufs: -14, voice: 'file', safeArea: { top: 220, right: 180, bottom: 400, left: 60 }, ...more,
});
const verdict = (...shots) => checkShots(real, ask(shots), { id: 'leaf', script, projectDir: root }).then(() => 'fine', (error) => error.message);

test('a picture or a clip is measured by the engine before the voice, at the sizes the guide gives', async () => {
  const [, width, height] = /at least (\d+) × (\d+) pixels with `fill`/.exec(doc('docs/render-plan.md')).map(Number);
  const fill = { fit: 'fill', center: {} };
  for (const [w, h, more, fine] of [
    [width, height, fill, true], [width - 2, height, fill, false], [width, height - 2, fill, false],
    [width, 300, {}, true], [width - 2, 300, {}, false], [300, height, {}, true], [300, height - 2, {}, false],
  ]) {
    const said = await verdict(image(w, h, more));
    if (fine) assert.equal(said, 'fine', `${w} × ${h}`);
    else assert.match(said, new RegExp(`scene s1, layer image \\(work/leaf/assets/${w}x${h}\\.png\\): IMAGEN_CHICA: .*Image is ${w} × ${h}\\. .*use at least \\d+ × \\d+`));
  }
  // Every one that is small is named, also by the part "crop" keeps, and the others are not.
  const half = { x: 0, y: 0, width: 0.5, height: 0.5 };
  const said = await verdict(image(1080, 1920, fill), image(1000, 1000, { crop: half }), image(200, 200));
  assert.match(said, /1000x1000\.png\): IMAGEN_CHICA: .*Image is 500 × 500\..* That is the part "crop" keeps\./);
  assert.match(said, /200x200\.png\): IMAGEN_CHICA: .*Image is 200 × 200\.[^\n]*for vertical\.$/m);
  assert.doesNotMatch(said, /1080x1920/);

  const film = 'work/leaf/assets/film.mp4';
  put(join(root, film), '');
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=320x240:r=25:d=0.4', '-pix_fmt', 'yuv420p', join(root, film)]);
  assert.match(await verdict({ type: 'clip', asset: film }), /layer clip \(work\/leaf\/assets\/film\.mp4\): CLIP_CHICO: .*Clip is 320 × 240\./);
  // The other engine is no way out of this; a larger file is, or less crop when there is one.
  assert.match(said, /\nUse a larger picture or clip, or a "crop" that keeps more of it\.$/);
  const small = await verdict(image(200, 200));
  assert.match(small, /\nUse a larger picture or clip\.$/);
  assert.doesNotMatch(said + small, /usual engine/);
  const wrong = await verdict(image(1080, 1920, { crop: { x: 0.5, y: 0, width: 0.6, height: 1 } }));
  assert.match(wrong, /RECORTE_INVALIDO: [\s\S]*\nTo draw it as it is, use the usual engine: /);
  // What depends on the voice waits for it: this clip is shorter than its scene and starts late.
  assert.equal(await verdict({ type: 'clip', asset: film, start: 9, crop: { x: 0, y: 0, width: 1, height: 1 } }).then((line) => /CLIP_CORTO/.test(line)), false);
});

test('with "move", the sizes of the guide are enough for the scenes it says', async () => {
  const [, seconds, w, h, w2, h2, fast] = /For up to (\d+) seconds, (\d+) × (\d+) is enough at\s+the default speed, and (\d+) × (\d+) up to speed (\d+)/.exec(doc('docs/render-plan.md')).map(Number);
  // A small picture makes the engine say the least it takes.
  const least = async (type, speed) => {
    const asked = ask([image(270, 480, { fit: 'fill', center: {}, move: { type, ...(speed ? { speed } : {}) } })]);
    const step = (seconds * 48000) / 4;
    const words = { 'scene-1': scene.narration.split(' ').map((palabra, i) => ({ palabra, inicio: i * step, fin: (i + 1) * step - 100 })) };
    const error = await real.chequear(asked.request, { palabras: words, imagenes: locate(asked, root, 'leaf').pictures }).then(() => assert.fail('it was taken'), (e) => e);
    return /at least (\d+) × (\d+)/.exec(error.errores.find((e) => e.codigo === 'IMAGEN_CHICA').ingles).slice(1).map(Number);
  };
  for (const type of ['in', 'out', 'left', 'up']) {
    const [normal, quick] = [await least(type), await least(type, fast)];
    assert.ok(normal[0] > 540 && normal[0] <= w && normal[1] <= h, `${type}: ${normal}`);
    assert.ok(quick[0] > w && quick[0] <= w2 && quick[1] <= h2, `${type}, speed ${fast}: ${quick}`);
  }
});

test('a picture that is too small asks for no voice and leaves the previous video', async () => {
  let asked = 0;
  PROVIDERS.counted = { synthesize: async () => { asked += 1; throw new Error('the voice was asked'); } };
  save('script.json', script);
  const plan = (shot) => save('render-plan.json', { id: 'leaf', width: 1080, height: 1920, fps: 30, engine: 'shorts-engine', voice: { provider: 'counted' }, scenes: [{ scene: 's1', seconds: 1, layers: [shot, ...texts] }] });
  mkdirSync(join(item, 'out'));
  writeFileSync(join(item, 'out', 'video.mp4'), 'the previous video');
  plan(image(200, 200));
  await assert.rejects(renderItem(root, 'leaf', {}), /IMAGEN_CHICA: [\s\S]*is still the previous video/);
  assert.equal(asked, 0);
  assert.equal(existsSync(join(root, '.render-pending')), false);
  plan(image(1080, 1920));
  await assert.rejects(renderItem(root, 'leaf', {}), /the voice was asked/);
  assert.equal(asked, 1);
  // A card has nothing to measure.
  await checkShots({ chequear: () => assert.fail('nothing to check') }, translate({ id: 'leaf', script, layers: [[{ type: 'background' }, ...texts]], fps: 30, lufs: -14, voice: 'file', safeArea: { top: 220, right: 180, bottom: 400, left: 60 } }), { id: 'leaf', script, projectDir: root });
});

test('a file outside the project is told where to go, by what it is', () => {
  const outside = join(temp, 'outside.png');
  put(outside, 'x');
  const advice = /path leaves the project: .*Copy the file to work\/leaf\/assets\/ with its \.license\.json, and write that path in render-plan\.json/;
  for (const files of [{ images: { a: '../outside.png' } }, { clips: { a: outside } }, { music: '../outside.png' }]) {
    assert.throws(() => locate({ images: {}, clips: {}, ...files }, root, 'leaf'), advice);
  }
  save('script.json', script);
  save('render-plan.json', { id: 'leaf', width: 1080, height: 1920, fps: 30, engine: 'shorts-engine', voice: { provider: 'mine' }, scenes: [{ scene: 's1', seconds: 1, layers: [{ type: 'image', asset: '../outside.png' }, ...texts] }] });
  assert.ok(checkWork(root, { id: 'leaf' }).errors.some((line) => advice.test(line)));
  // A font has no license file to bring.
  writeFileSync(join(root, 'shortforge.config.yaml'), 'style: { font: ../outside.ttf }');
  assert.throws(() => loadStyle(root), (error) => /Copy the font into the project, to a real folder such as fonts\//.test(error.message) && !/license/.test(error.message));
  rmSync(join(root, 'shortforge.config.yaml'));
  // With the whole of work/ behind a link, a copy there would be outside too.
  const linked = join(temp, 'linked');
  mkdirSync(linked);
  mkdirSync(join(temp, 'elsewhere', 'leaf', 'assets'), { recursive: true });
  symlinkSync(join(temp, 'elsewhere'), join(linked, 'work'), 'junction');
  assert.throws(() => locate({ images: { a: 'work/leaf/assets/a.png' }, clips: {} }, linked, 'leaf'), (error) => /keep the real folder inside the project/.test(error.message) && !/Copy the file/.test(error.message));
});

test('captions moved down clear a 16:9 picture shown whole, which "protect" alone does not, down to y=1290, and without "protect" the engine clears it', async () => {
  const captions = { position: 70, lines: 1 };
  const words = { 'scene-1': scene.narration.split(' ').map((palabra, i) => ({ palabra, inicio: i * 24000, fin: i * 24000 + 20000 })) };
  const errors = (look, shot) => {
    const asked = ask([shot], { look });
    return real.chequear(asked.request, { palabras: words, imagenes: locate(asked, root, 'leaf').pictures }).then(() => [], (error) => error.errores.map((e) => [e, describe(e, script, asked)]));
  };
  const check = async (look, shot = wide) => (await errors(look, shot)).map(([e]) => `${e.codigo} ${e.id}`);
  // A 16:9 picture whose subject takes all its height.
  const wide = image(1080, 608, { protect: { x: 0.2, y: 0, width: 0.4, height: 1 } });
  assert.deepEqual(await check({}), ['TEXTO_SOBRE_BORDE subtitulo-0', 'REGION_TAPADA subtitulo-0']);
  assert.deepEqual(await check({ captions }), []);
  // A taller one, down to where the captions start and past it.
  const limit = 1290;
  const tall = (bottom) => image(1080, 1200, { protect: { x: 0.2, y: 0.4, width: 0.4, height: (bottom - 360) / 1200 - 0.4 } });
  assert.deepEqual(await check({ captions }, tall(limit)), []);
  assert.deepEqual(await check({ captions }, tall(limit + 40)), ['REGION_TAPADA subtitulo-0']);
  // Captions off the region are still over the edge of the picture, and the message says what else holds it there.
  const small = await errors({}, image(1080, 608, { protect: { x: 0.2, y: 0.1, width: 0.4, height: 0.5 } }));
  assert.deepEqual(small.map(([e]) => `${e.codigo} ${e.id}`), ['TEXTO_SOBRE_BORDE subtitulo-0']);
  assert.match(small[0][1], /"fit": "fill".*"captions\.position"\. "protect" also keeps the picture in the middle/);
  assert.deepEqual(await check({}, image(1080, 608)), []);
});

test('check notes a picture that stays still for a whole scene, and only that', () => {
  const still = image(1080, 1920);
  const moves = { fit: 'fill', center: { x: 0.5, y: 0.5 }, move: { type: 'in' } };
  save('script.json', script);
  const notes = (seconds, ...shots) => {
    const plan = { id: 'leaf', width: 1080, height: 1920, fps: 30, engine: 'shorts-engine', voice: { provider: 'mine' }, scenes: [{ scene: 's1', seconds, layers: [...shots, ...texts] }] };
    save('render-plan.json', plan);
    const safeArea = { top: 999, right: 999, bottom: 999, left: 999 };
    save('out/engine-report.json', { id: 'leaf', engine: 'shorts-engine', engineVersion: '1', sourceSha256: sourceHash(plan, script, root), videoSha256: sha256('x'), safeArea });
    // A plan that is not valid gets no note either, and would prove nothing.
    assert.ok(loadValidators()['render-plan'](plan), JSON.stringify(plan));
    return checkWork(root, { id: 'leaf' }).notes.filter((line) => /stays still/.test(line));
  };
  // A video already approved is not asked to change; the approval of another render does not count.
  const approval = (videoSha256) => save('approval.json', { id: 'leaf', approvedBy: 'owner', approvedAt: '2026-01-15T12:00:00Z', video: 'out/video.mp4', videoSha1: '0'.repeat(40), videoSha256, platforms: ['youtube'] });
  approval(sha256(readFileSync(join(item, 'out', 'video.mp4'))));
  assert.deepEqual(notes(6, still), []);
  approval('0'.repeat(64));
  assert.equal(notes(6, still).length, 1);
  rmSync(join(item, 'approval.json'));
  assert.match(notes(3.1, still).join(), /scene s1, image work\/leaf\/assets\/1080x1920\.png \(render-plan\.json: scenes\[0\]\.layers\[0\]\) stays still for 3\.1 s, from 0\.0 to 3\.1 s of the video \(limit 3 s\): show another step or picture there, or give it "move", which needs "fit": "fill"/);
  for (const [seconds, ...shots] of [[3, still], [6, { ...still, ...moves }], [6, still, still], [6, { type: 'clip', asset: 'work/leaf/assets/film.mp4' }], [6, { type: 'background' }]]) {
    assert.deepEqual(notes(seconds, ...shots), [], JSON.stringify([seconds, shots]));
  }
});
