// Pictures and clips one after another with shorts-engine: what is asked for, what
// is refused, and one short video made for real.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chequear } from 'shorts-engine';
import { checkWork } from '../cli/lib/check.mjs';
import { binary, ffmpeg } from '../cli/lib/engine.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { describe, hashFiles, renderShorts, sourceHash, translate } from '../cli/lib/shorts-engine.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';
import { recording } from './fixtures/tone-voice.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-shorts-clips-'));
after(() => rmSync(root, { recursive: true, force: true }));
const film = join(root, 'film.mp4');
const photo = join(root, 'leaf.png');

// Three seconds: the left half is red; the right one is blue, and green after the
// first second. One pixel tells the side and the moment it comes from.
before(() => {
  const box = (color, when) => `drawbox=x=960:w=960:h=1080:color=${color}:t=fill:enable='${when}'`;
  ffmpeg(['-y', '-f', 'lavfi', '-i', `color=red:s=1920x1080:r=25:d=3,${box('blue', 'lt(t,1)')},${box('0x00ff00', 'gte(t,1)')}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', film]);
  const art = createCanvas(1080, 1920);
  const ctx = art.getContext('2d');
  ctx.fillStyle = '#ffff00';
  ctx.fillRect(0, 0, 1080, 1920);
  writeFileSync(photo, art.toBuffer('image/png'));
});

const scene = { id: 's1', narration: 'Seeds sleep until spring.', onScreen: 'Seeds sleep', visual: 'v' };
const texts = [{ type: 'text' }, { type: 'caption' }];
const ask = (shots, more = {}) => translate({
  id: 'leaf', script: { language: 'en', scenes: [scene] }, layers: [[...shots, ...texts]], fps: 24, lufs: -14, voice: 'file',
  safeArea: { top: 250, right: 180, bottom: 440, left: 60 }, ...more,
});
const clip = { type: 'clip', asset: 'film.mp4' };
const image = { type: 'image', asset: 'leaf.png' };
const words = { 'scene-1': scene.narration.split(' ').map((palabra, i) => ({ palabra, inicio: i * 24000, fin: i * 24000 + 20000 })) };
const files = { 'film.mp4': film, 'leaf.png': photo };
const pathsOf = (assets) => Object.fromEntries(Object.entries(assets).map(([name, asset]) => [name, files[asset]]));
/** What the engine itself says of a translation, with no rendering. */
const theirs = ({ request, images, clips }) => chequear(request, { palabras: words, imagenes: pathsOf(images), clips: pathsOf(clips), ffmpeg: binary(), ffprobe: join(dirname(binary()), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe') });

test('every setting of a picture or a clip is translated, and the engine takes it', async () => {
  const crop = { x: 0, y: 0.1, width: 1, height: 0.9 };
  const asked = ask([
    { ...clip, start: 0.5, speed: 0.5, fit: 'fill', center: { x: 0.9 }, crop },
    { ...image, at: '@until', fit: 'fill', center: { x: 0.4, y: 0.6 }, transition: 'punch' },
    { ...clip, at: 'end-0.3', freeze: true },
  ]);
  const recorte = { x: 0, y: 0.1, ancho: 1, alto: 0.9 };
  assert.deepEqual(asked.request.escenas[0].parametros, {
    titulo: 'Seeds sleep',
    planos: [
      { clip: 'clip-1', inicio: 0.5, velocidad: 0.5, modo: 'llena', centro: { x: 0.9 }, recorte },
      { imagen: 'image-1-2', en: '@until', modo: 'llena', centro: { x: 0.4, y: 0.6 }, transicion: 'golpe' },
      { clip: 'clip-1', en: 'fin-0.3', modo: 'entera', final: 'congelar' },
    ],
  });
  // One file, one name, however many shots use it.
  assert.deepEqual([asked.images, asked.clips], [{ 'image-1-2': 'leaf.png' }, { 'clip-1': 'film.mp4' }]);
  await theirs(asked);
  // Only one, and with nothing set, needs no list.
  const alone = ask([clip]);
  assert.deepEqual(alone.request.escenas[0].parametros, { clip: 'clip-1', modo: 'entera', titulo: 'Seeds sleep' });
  await theirs(alone);
  assert.equal('final' in ask([{ ...clip, freeze: false }]).request.escenas[0].parametros, false);
  // A second one of the same kind, with no moment given.
  await theirs(ask([image, clip, image]));
});

test('a clip that ends before its scene holds its last frame', async () => {
  const short = { ...clip, start: 2.5 };
  await assert.rejects(theirs(ask([short])), { codigo: 'CLIP_CORTO' });
  await theirs(ask([{ ...short, freeze: true }]));
});

test('a picture can move, and keeps in view the part it protects', async () => {
  const protect = { x: 0.4, y: 0.45, width: 0.2, height: 0.1 };
  const moving = (move) => ask([{ ...image, fit: 'fill', protect, move }]);
  assert.deepEqual(moving({ type: 'in', speed: 3 }).request.escenas[0].parametros, {
    titulo: 'Seeds sleep', imagen: 'image-1', modo: 'llena', proteger: { x: 0.4, y: 0.45, ancho: 0.2, alto: 0.1 }, movimiento: { tipo: 'acercar', velocidad: 3 },
  });
  const types = { in: 'acercar', out: 'alejar', left: 'izquierda', right: 'derecha', up: 'arriba', down: 'abajo' };
  for (const [type, tipo] of Object.entries(types)) {
    const asked = moving({ type });
    assert.deepEqual(asked.request.escenas[0].parametros.movimiento, { tipo });
    await theirs(asked);
  }
});

test('the plan and the engine take the same limits', async () => {
  const schema = loadValidators()['render-plan'];
  const plan = (layer) => ({ id: 'leaf', width: 1080, height: 1920, fps: 24, voice: { provider: 'file' }, scenes: [{ scene: 's1', seconds: 1, layers: [layer, ...texts] }] });
  for (const [settings, fine] of [
    [{ speed: 0.1 }, true], [{ speed: 0.09 }, false], [{ speed: 4, freeze: true }, true], [{ speed: 4.1, freeze: true }, false],
    [{ start: 0 }, true], [{ start: -0.1 }, false],
    [{ protect: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 } }, true], [{ protect: { x: 0, y: 0, width: 0, height: 1 } }, false],
    [{ fit: 'fill', center: { x: 0, y: 1 } }, true], [{ fit: 'fill', center: { x: -0.1 } }, false], [{ fit: 'fill', center: { y: 1.1 } }, false],
    [{ crop: { x: 0, y: 0, width: 1, height: 1 } }, true], [{ crop: { x: 0, y: 0, width: 0, height: 1 } }, false], [{ crop: { x: 0, y: 0, width: 1.1, height: 1 } }, false],
  ]) {
    const layer = { ...clip, ...settings };
    const named = JSON.stringify(settings);
    assert.equal(schema(plan(layer)), fine, `schema: ${named}`);
    if (!fine) await assert.rejects(theirs(ask([layer])), undefined, `engine: ${named}`);
  }
  for (const [speed, fine] of [[1, true], [10, true], [0.9, false], [10.1, false]]) {
    const layer = { ...image, fit: 'fill', center: { x: 0.5 }, move: { type: 'in', speed } };
    assert.equal(schema(plan(layer)), fine, `schema: move ${speed}`);
    if (fine) await theirs(ask([layer]));
    else await assert.rejects(theirs(ask([layer])), undefined, `engine: move ${speed}`);
  }
  // The good ones together, as the engine measures the clip each time.
  await theirs(ask([
    { ...clip, speed: 0.1, start: 0, fit: 'fill', center: { x: 0, y: 1 }, crop: { x: 0, y: 0, width: 1, height: 1 } },
    { ...clip, speed: 4, freeze: true },
  ]));
  for (const [at, fine] of [[0.5, true], ['@until', true], ['@until#1+0.2', true], ['end-1.5', true], [0, false], ['until', false], ['end+1', false], ['fin-1', false]]) {
    assert.equal(schema(plan({ ...image, at })), fine, `at ${at}`);
  }
  assert.equal(schema(plan({ type: 'clip' })), false, 'a clip with no file');
  assert.equal(schema(plan({ ...clip, transition: 'fade' })), false);
});

test('what cannot be is refused before rendering, with the scene, the layer and the way out', () => {
  for (const [shots, message] of [
    [[{ ...image, fit: 'fill' }], 'scene s1, layer image: "fit": "fill" cuts the picture, so give "center"'],
    [[{ ...image, center: { x: 0.4 } }], 'scene s1, layer image: "center" needs "fit": "fill"'],
    [[{ ...clip, fit: 'whole', center: { x: 0.4 } }], 'scene s1, layer clip: "center" needs "fit": "fill"'],
    [[{ ...image, move: { type: 'in' } }], 'scene s1, layer image: "move" needs "fit": "fill"'],
    [[{ ...clip, fit: 'fill', move: { type: 'in' } }], 'scene s1, layer clip: shorts-engine has no "move" setting'],
    [[{ ...clip, at: 1 }, image], 'scene s1, layer clip: the first one starts with the scene, so it takes no "at"'],
    [[clip, { ...image, at: 1 }, clip], 'scene s1, layer clip: give "at" to every picture and clip after the first, or to none'],
    [[{ ...image, speed: 2 }], 'scene s1, layer image: shorts-engine has no "speed" setting'],
    [[{ ...clip, zoom: 0.1 }], 'scene s1, layer clip: shorts-engine has no "zoom" setting'],
    [[clip, { type: 'label' }], 'scene s1, layer label: shorts-engine has no place for it over a picture or a clip'],
  ]) {
    assert.throws(() => ask(shots, { script: { language: 'en', scenes: [{ ...scene, label: 'GARDEN' }] } }), (error) => error.message.includes(message) && error.message.includes('shortforge render leaf --engine built-in'), message);
  }
  // The way out says what else it takes, or it would be refused too.
  assert.throws(() => ask([clip, { ...image, speed: 2 }], { music: { asset: 'calm.wav' } }), /\(it does not have "music", "clip" and "speed": take them out of render-plan\.json first\)/);
  // With nothing to take out, it says only the command.
  assert.throws(() => ask([image, { type: 'label' }], { script: { language: 'en', scenes: [{ ...scene, label: 'GARDEN' }] } }), /\nTo draw it as it is, use the usual engine: shortforge render leaf --engine built-in$/);
});

test('an engine error names the file and the fields of the plan', async () => {
  const say = async (shots) => {
    const asked = ask(shots);
    const error = await theirs(asked).then(() => assert.fail('the engine took it'), (e) => e);
    return (error.errores ?? [error]).map((e) => describe(e, { scenes: [scene] }, asked)).join('\n');
  };
  assert.match(await say([{ ...clip, start: 2.5 }]), /^scene s1, layer clip \(film\.mp4\): CLIP_CORTO: .*lower "speed", .*set "freeze" to true to hold the last frame/);
  assert.match(await say([{ ...clip, start: 9, freeze: true }]), /^scene s1, layer clip \(film\.mp4\): CLIP_CORTO: .*Set "start" to [\d.]+ or less/);
  assert.match(await say([{ ...clip, crop: { x: 0.5, y: 0, width: 0.6, height: 1 } }]), /layer clip \(film\.mp4\): RECORTE_INVALIDO: .*"crop" must be inside .* x \+ width and y \+ height up to 1, width and height above 0/);
  const region = { x: 0, y: 0, width: 1, height: 1 };
  const outside = await say([{ ...image, fit: 'fill', protect: region, move: { type: 'in' } }]);
  assert.match(outside, /layer image \(leaf\.png\): REGION_FUERA: .*"protect" region .* a lower "speed" or another "type" of "move", "fit": "whole" without "move"/);
  assert.match(await say([{ ...image, protect: { ...region, x: 0.5 } }]), /REGION_INVALIDA: .*"protect" region .* x \+ width/);
  assert.match(await say([{ ...clip, protect: { x: 0, y: 0, width: 0.1, height: 0.1 } }]), /layer clip \(film\.mp4\): REGION_FUERA/);
  assert.match(await say([clip, { ...image, at: '@spring' }, { ...clip, at: '@until' }]), /^scene s1: PLANOS_DESORDENADOS: .*Give "at" to every shot/);
  assert.match(await say([{ ...clip, crop: { x: 0, y: 0, width: 0.2, height: 0.2 } }]), /layer clip \(film\.mp4\): CLIP_CHICO: /);
});

test('a clip needs its license and goes to the engine as a file', async () => {
  const calls = [];
  const engine = { renderizar: async (request, options) => { calls.push(options.clips); throw new Error('stop'); } };
  const context = { id: 'leaf', script: { scenes: [scene] }, projectDir: root, workDir: 'w', takes: ['1.wav'] };
  await assert.rejects(renderShorts(engine, ask([clip]), context), /no license file for film\.mp4/);
  await assert.rejects(renderShorts(engine, ask([{ ...clip, asset: '../film.mp4' }]), context), /path leaves the project/);
  assert.deepEqual(calls, []);
  writeFileSync(`${film}.license.json`, '{}');
  await assert.rejects(renderShorts(engine, ask([clip]), context), /stop/);
  assert.deepEqual(calls, [{ 'clip-1': film }]);
});

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
function demo(change) {
  const dir = mkdtempSync(join(root, 'demo-'));
  cpSync(example, dir, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  const item = join(dir, 'work', 'glass-rain');
  const plan = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
  const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
  save('render-plan.json', change(plan));
  return { dir, item, save, plan: change(plan) };
}

test('a clip of more than 2 GiB has a hash too', () => {
  const dir = mkdtempSync(join(root, 'big-'));
  const big = join(dir, 'big.mp4');
  writeFileSync(big, '');
  truncateSync(big, 2 ** 31 + 1); // Node refuses to read a file this long in one go.
  try {
    const used = { scenes: [{ layers: [{ ...clip, asset: 'big.mp4' }] }] };
    const whole = hashFiles(used, dir).get('big.mp4');
    assert.match(whole, /^[0-9a-f]{64}$/);
    truncateSync(big, 2 ** 31);
    assert.notEqual(hashFiles(used, dir).get('big.mp4'), whole);
  } finally {
    rmSync(big);
  }
});

test('the built-in engine refuses clips and the settings it would leave out', async () => {
  PROVIDERS.unused = { synthesize: () => assert.fail('the voice was made for a video that cannot be') };
  for (const [layer, message] of [
    [clip, /scene s1, layer clip: the built-in engine does not draw this layer: render with --engine shorts-engine, or take "clip" out/],
    [{ ...image, crop: { x: 0, y: 0, width: 1, height: 0.5 } }, /scene s1, layer image: the built-in engine has no "crop" setting/],
    [{ ...image, at: 1 }, /scene s1, layer image: the built-in engine has no "at" setting/],
    [{ ...image, move: { type: 'in' } }, /scene s1, layer image: the built-in engine has no "move" setting/],
  ]) {
    const { dir, item, plan } = demo((p) => ({ ...p, scenes: p.scenes.map((s, i) => (i ? s : { ...s, layers: [layer, ...texts] })) }));
    await assert.rejects(renderItem(dir, 'glass-rain', { tts: 'unused' }), message);
    assert.deepEqual(JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8')), plan);
  }
});

test('another clip under the same name makes the report out of date', () => {
  const { dir, item, save, plan } = demo((p) => ({
    ...p, engine: 'shorts-engine', voice: { provider: 'file' }, scenes: p.scenes.map((s) => ({ ...s, layers: [{ type: 'clip', asset: 'clips/rain.mp4' }, ...texts] })),
  }));
  const script = JSON.parse(readFileSync(join(item, 'script.json'), 'utf8'));
  const rain = join(dir, 'clips', 'rain.mp4');
  mkdirSync(join(dir, 'clips'));
  mkdirSync(join(item, 'out'));
  for (const name of ['video.mp4', 'sheet.jpg', 'cover.jpg']) writeFileSync(join(item, 'out', name), 'x');
  writeFileSync(rain, 'one clip');
  save('out/engine-report.json', {
    id: 'glass-rain', engine: 'shorts-engine', engineVersion: '0.1.0', videoSha256: sha256('x'),
    sourceSha256: sourceHash(plan, script, dir), safeArea: { top: 250, right: 180, bottom: 440, left: 60 },
  });
  const found = () => checkWork(dir, { id: 'glass-rain' }).errors.filter((e) => /engine-report|clip/.test(e)).join('\n');
  assert.match(found(), /clip "clips\/rain\.mp4" has no license file with "license" and "source"/);
  writeFileSync(`${rain}.license.json`, JSON.stringify({ license: 'CC0-1.0', source: 'made by this test' }));
  assert.equal(found(), '');
  writeFileSync(rain, 'another clip');
  assert.match(found(), /the script, plan, images or clips changed/);
  assert.throws(() => prepareQa(dir, 'glass-rain'), /the script, plan, images or clips changed/);
});

test('a clip and then a picture are drawn where the plan says', async () => {
  const project = mkdtempSync(join(root, 'real-'));
  const item = join(project, 'work', 'leaf');
  mkdirSync(join(item, 'assets'), { recursive: true });
  for (const name of ['film.mp4', 'leaf.png']) {
    cpSync(files[name], join(item, 'assets', name));
    writeFileSync(join(item, 'assets', `${name}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'made by this test' }));
  }
  const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
  save('state.json', { id: 'leaf', step: 'scripted', owner: null, blocked: null, updatedAt: '2026-01-15T12:00:00Z', evidence: { step: 'scripted', kind: 'check', ref: 'none' } });
  save('research.json', { id: 'leaf', facts: [{ id: 'f1', claim: 'c', status: 'unverified' }] });
  save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes: [scene] });
  const layers = [
    { type: 'clip', asset: 'work/leaf/assets/film.mp4', start: 1, fit: 'fill', center: { x: 1 } },
    { type: 'image', asset: 'work/leaf/assets/leaf.png', at: 1, transition: 'punch' },
    ...texts,
  ];
  save('render-plan.json', { id: 'leaf', width: 1080, height: 1920, fps: 24, voice: { provider: 'silent' }, scenes: [{ scene: 's1', seconds: 1, layers }] });
  const voice = join(project, 'voice.wav');
  recording(voice, [scene]);

  const { mp4 } = await renderItem(project, 'leaf', { engine: 'shorts-engine', audio: voice });
  assert.deepEqual(JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8')).scenes[0].layers, layers);
  // Length is up to the platform, and this one is as short as it can be.
  assert.deepEqual(checkWork(project, { id: 'leaf' }).errors.filter((e) => !/duration/.test(e)), []);
  const colorAt = async (seconds) => {
    const still = join(project, 'still.png');
    ffmpeg(['-y', '-ss', String(seconds), '-i', mp4, '-frames:v', '1', still]);
    const ctx = createCanvas(1080, 1920).getContext('2d');
    ctx.drawImage(await loadImage(readFileSync(still)), 0, 0);
    // Both sides, half way up, where there is no text.
    return [100, 980].map((x) => [...ctx.getImageData(x, 960, 1, 1).data].slice(0, 3).map((v) => (v > 128 ? 1 : 0)).join(''));
  };
  // Green on both sides: from second 1 of the file, and its right half alone.
  assert.deepEqual(await colorAt(0.2), ['010', '010']);
  assert.deepEqual(await colorAt(0.9), ['010', '010']);
  assert.deepEqual(await colorAt(1.1), ['110', '110']);
});
