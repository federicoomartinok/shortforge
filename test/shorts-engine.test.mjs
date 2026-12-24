// What shorts-engine is asked for, what is refused before rendering, and how its
// errors read. Nothing here renders: shorts-engine-render.test.mjs does, once.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chequear } from 'shorts-engine';
import { checkWork } from '../cli/lib/check.mjs';
import { UNFINISHED } from '../cli/lib/check-render.mjs';
import { fingerprint } from '../cli/lib/engine.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { describe, loadShortsEngine, renderShorts, translate } from '../cli/lib/shorts-engine.mjs';
import { coverFrame, sheetFrames } from '../cli/lib/stills.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-shorts-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

const card = { id: 's1', narration: 'Seeds sleep until spring.', onScreen: 'Seeds sleep', label: 'GARDEN', visual: 'v' };
const photo = { id: 's2', narration: 'Then the first leaf opens.', onScreen: 'First leaf', visual: 'v' };
const LAYERS = {
  s1: [{ type: 'background' }, { type: 'text' }, { type: 'label' }, { type: 'caption' }],
  s2: [{ type: 'image', asset: 'art/leaf.png' }, { type: 'text' }, { type: 'caption' }],
};
const ask = ({ scenes = [card, photo], layers = scenes.map((s) => LAYERS[s.id]), language = 'en', ...more } = {}) => translate({
  id: 'leaf', script: { language, scenes }, layers, fps: 30, lufs: -14, voice: 'file',
  safeArea: { top: 250, right: 180, bottom: 440, left: 60 }, ...more,
});
/** The words shorts-engine would work out from a voice, for a check with none. */
const spoken = (request) => Object.fromEntries(request.escenas.map(({ voz: [{ toma, frase }] }) => [toma,
  frase.split(' ').map((palabra, i) => ({ palabra, inicio: i * 24000, fin: i * 24000 + 20000 }))]));

test('a card, a picture, the voice, the captions, the margins and the loudness are translated', async () => {
  const { request, images } = ask();
  assert.deepEqual(images, { 'image-2': 'art/leaf.png' });
  assert.deepEqual(request, {
    version: 1, fps: 30, idioma: 'en', audio: { lufs: -14 }, total: 0,
    salidas: [{ id: 'vertical', formato: 'vertical', zonas: [{ nombre: 'platform', arriba: 250, derecha: 180, abajo: 440, izquierda: 60 }] }],
    escenas: [
      { id: 's1', anim: 'tarjeta', parametros: { rotulo: 'GARDEN', texto: 'Seeds sleep' }, voz: [{ toma: 'scene-1', frase: card.narration, pausa: 14400 }], subtitulos: { palabras: 3 } },
      { id: 's2', anim: 'imagen', parametros: { imagen: 'image-2', modo: 'entera', titulo: 'First leaf' }, voz: [{ toma: 'scene-2', frase: photo.narration, pausa: 14400 }], subtitulos: { palabras: 3 } },
    ],
  });
});

test('the engine takes the translation of the layers a new scene gets, with no label', async () => {
  const { request } = ask({ scenes: [card], layers: [[{ type: 'background' }, { type: 'text' }, { type: 'caption' }]] });
  assert.equal(request.escenas[0].parametros.rotulo, '—');
  const [line] = await chequear(request, { palabras: spoken(request) });
  assert.equal(line.lufs, -14);
  assert.deepEqual(line.escenas[0].subtitulos.map((c) => c.texto).join(' '), card.narration);
});

test('the language is sent when the engine has it, and left out otherwise', () => {
  assert.equal(ask({ language: 'es-AR' }).request.idioma, 'es');
  assert.equal('idioma' in ask({ language: 'pt' }).request, false);
});

test('what the engine cannot draw is refused, with the scene, the layer and the way out', () => {
  const s1 = (...layers) => () => ask({ scenes: [{ ...card, note: 'n' }], layers: [layers] });
  const [background, text, , caption] = LAYERS.s1;
  for (const [make, message] of [
    ...['stars', 'nebula', 'planet', 'orbit', 'logo', 'camera', 'note'].map((type) => [s1(background, { type }, text, caption), `scene s1, layer ${type}: shorts-engine does not draw this layer`]),
    [s1({ type: 'background', color: '#000000' }, text, caption), 'scene s1, layer background: shorts-engine has no "color" setting'],
    [s1(background, { type: 'text', color: '#ffffff', animate: 'fade' }, caption), 'scene s1, layer text: shorts-engine has no "animate" setting'],
    [s1(background, text, { type: 'caption', plate: false }), 'scene s1, layer caption: shorts-engine has no "plate" setting'],
    [s1(background, text, text, caption), 'scene s1, layer text: shorts-engine draws only one per scene'],
    [s1(background, text), 'scene s1, layer caption: it is missing, and shorts-engine cannot leave the captions out'],
    [s1(background, caption), 'scene s1, layer text: a scene with no picture is a card'],
    [s1(...LAYERS.s2, { type: 'label' }), 'scene s1, layer label: shorts-engine has no place for it over a picture'],
    [() => ask({ voice: 'silent' }), 'voice "silent": shorts-engine needs a real voice'],
    [() => ask({ lufs: -25 }), 'audio.lufs is -25 in shortforge.config.yaml: shorts-engine takes -24 to -12'],
    [() => ask({ lufs: -11 }), 'audio.lufs is -11'],
  ]) {
    assert.throws(make, (error) => error.message.includes(message) && error.message.includes('shortforge render leaf --engine built-in'), message);
  }
  assert.doesNotThrow(() => ask({ lufs: -24 }));
  assert.doesNotThrow(() => ask({ lufs: -12 }));
});

test('an engine error keeps its code and English text, tied to the scene and layer', async () => {
  const long = { ...card, label: 'A LABEL THAT IS FAR TOO LONG FOR THE ONE LINE THAT A CARD LEAVES IT AT THE TOP' };
  const asked = ask({ scenes: [long], layers: [LAYERS.s1] });
  const check = { renderizar: (request) => chequear(request, { palabras: spoken(request) }) };
  await assert.rejects(renderShorts(check, asked, { id: 'leaf', script: { scenes: [long] }, takes: [] }), (error) => {
    assert.match(error.message, /scene s1, layer label: BLOQUE_NO_ENTRA: .*Shorten the text/);
    assert.match(error.message, /--engine built-in/);
    return true;
  });
  // A take is a scene of the script.
  assert.equal(describe({ codigo: 'GRABACION_MUDA', ingles: 'Silent.', toma: 'scene-2' }, { scenes: [card, photo] }), 'scene s2: GRABACION_MUDA: Silent.');
});

test('a title that is not what the voice says keeps the captions, and the warning names the plan', async () => {
  const picture = join(temp(), 'leaf.png');
  writeFileSync(picture, createCanvas(1080, 1920).toBuffer('image/png'));
  const checked = async (one) => {
    const { request } = ask({ scenes: [one], layers: [LAYERS.s2] });
    const lines = [];
    const [{ escenas: [scene] }] = await chequear(request, {
      palabras: spoken(request), imagenes: { 'image-1': picture }, alAvisar: (warning) => lines.push(describe(warning, { scenes: [one] })),
    });
    return { lines, captions: scene.subtitulos.map((c) => c.texto).join(' ') };
  };
  const other = await checked({ ...photo, onScreen: 'A new season' });
  assert.equal(other.captions, photo.narration, 'no word is lost');
  assert.equal(other.lines.length, 1);
  assert.match(other.lines[0], /^layer text: VOZ_SIN_SUBTITULO: .*Scene s2 .*both the title and those captions are shown\. To show only the title, write those words in "onScreen"\.$/);
  assert.deepEqual(await checked({ ...photo, onScreen: 'Then the first leaf' }), { lines: [], captions: 'opens.' });
});

test('the voice goes as one recording or one file per scene, and a picture needs its license', async () => {
  const projectDir = temp();
  mkdirSync(join(projectDir, 'art'));
  writeFileSync(join(projectDir, 'art', 'leaf.png'), 'x');
  const calls = [];
  const engine = {
    async renderizar(request, options) {
      calls.push(options);
      const mp4 = join(projectDir, 'salida.mp4');
      writeFileSync(join(projectDir, 'linea.json'), JSON.stringify({ escenas: [{ inicio: 0, fin: 60, subtitulos: [{ inicio: 0, fin: 50 }] }] }));
      return { version: '9.9.9', salidas: [{ mp4 }] };
    },
  };
  const context = { id: 'leaf', script: { scenes: [card, photo] }, projectDir, workDir: 'w' };
  await assert.rejects(renderShorts(engine, ask(), { ...context, recording: 'voice.m4a' }), /no license file for art\/leaf\.png/);
  writeFileSync(join(projectDir, 'art', 'leaf.png.license.json'), '{}');
  assert.deepEqual(await renderShorts(engine, ask(), { ...context, recording: 'voice.m4a' }), {
    version: '9.9.9', mp4: join(projectDir, 'salida.mp4'), scenes: [{ start: 0, end: 60, captions: [{ start: 0, end: 50 }] }],
  });
  await renderShorts(engine, ask(), { ...context, takes: ['1.wav', '2.wav'] });
  assert.equal(calls[0].grabacion, 'voice.m4a');
  assert.equal(calls[0].voces, undefined);
  assert.equal(calls[0].imagenes['image-2'], join(projectDir, 'art', 'leaf.png'));
  assert.equal(calls[1].grabacion, undefined);
  assert.deepEqual(calls[1].voces, { 'scene-1': '1.wav', 'scene-2': '2.wav' });
});

test('an engine that is not installed says how to install it', async () => {
  const missing = () => Promise.reject(Object.assign(new Error('x'), { code: 'ERR_MODULE_NOT_FOUND' }));
  await assert.rejects(loadShortsEngine(missing), /shorts-engine is not installed: run "npm ci"/);
});

test('the sheet has the first frame and one per caption, and the cover has no caption', () => {
  const scenes = [{ start: 0, end: 60, captions: [{ start: 0, end: 20 }, { start: 20, end: 50 }] }, { start: 60, end: 90, captions: [] }];
  assert.deepEqual(sheetFrames(scenes), [0, 10, 35, 75]);
  assert.equal(coverFrame(scenes), 55);
  // A caption that stays to the end leaves no frame without one: the last of the scene, never past it.
  assert.equal(coverFrame([{ start: 0, end: 60, captions: [{ start: 0, end: 60 }] }]), 59);
});

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
function demo() {
  const root = temp();
  cpSync(example, root, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  return root;
}

test('a refused render writes nothing and asks for no voice', async () => {
  const root = demo();
  const plan = join(root, 'work', 'glass-rain', 'render-plan.json');
  const before = readFileSync(plan, 'utf8');
  PROVIDERS.unused = { synthesize: () => assert.fail('the voice was made for a video that cannot be') };
  await assert.rejects(renderItem(root, 'glass-rain', { engine: 'shorts-engine', tts: 'unused' }), /scene s1, layer planet: shorts-engine does not draw this layer/);
  await assert.rejects(renderItem(root, 'glass-rain', { engine: 'shorts' }), /unknown engine "shorts"/);
  assert.equal(readFileSync(plan, 'utf8'), before);
  assert.equal(existsSync(join(root, 'work', 'glass-rain', 'out', 'video.mp4')), false);
});

test('a failed render that only changes the engine leaves the old video refused, both ways', async () => {
  PROVIDERS.broken = { synthesize: () => { throw new Error('no voice today'); } };
  for (const [from, to, why] of [[undefined, 'shorts-engine', /does not draw this layer/], ['shorts-engine', 'built-in', /no voice today/]]) {
    const root = demo();
    const item = join(root, 'work', 'glass-rain');
    const plan = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
    writeFileSync(join(item, 'render-plan.json'), JSON.stringify({ ...plan, ...(from ? { engine: from } : {}), voice: { provider: 'broken' } }));
    mkdirSync(join(item, 'out'), { recursive: true });
    writeFileSync(join(item, 'out', 'video.mp4'), 'the previous video');
    const refused = () => checkWork(root, { id: 'glass-rain' }).errors.some((e) => e.includes(UNFINISHED));
    // The engine it already has is no change, so that failure leaves no word.
    await assert.rejects(renderItem(root, 'glass-rain', { engine: from ?? 'built-in' }), /is still the previous video/);
    assert.equal(refused(), false, `${from} again`);
    await assert.rejects(renderItem(root, 'glass-rain', { engine: to }), why);
    assert.equal(refused(), true, `to ${to}`);
  }
});

test('check ties the report to the video, the script, the plan and the margins', () => {
  const root = demo();
  const item = join(root, 'work', 'glass-rain');
  const read = (name) => JSON.parse(readFileSync(join(item, name), 'utf8'));
  const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
  const plan = { ...read('render-plan.json'), engine: 'shorts-engine', voice: { provider: 'file' } };
  const script = read('script.json');
  mkdirSync(join(item, 'out'));
  writeFileSync(join(item, 'out', 'video.mp4'), 'a video');
  const good = {
    id: 'glass-rain', engine: 'shorts-engine', engineVersion: '0.1.0', videoSha256: sha256('a video'),
    sourceSha256: fingerprint(plan, script, root), safeArea: { top: 250, right: 180, bottom: 440, left: 60 },
  };
  save('render-plan.json', plan);
  const found = () => checkWork(root, { id: 'glass-rain' }).errors.filter((e) => e.includes('engine-report') || e.includes('textBoxes'));
  assert.match(found().join(), /engine-report\.json: missing or unreadable/);
  save('out/engine-report.json', good);
  assert.deepEqual(found(), []);
  assert.match(checkWork(root, { id: 'glass-rain' }).notes.join('\n'), /shorts-engine times the captions/);
  for (const [change, message] of [
    [{ id: 'other' }, /does not name this video/],
    [{ engineVersion: '' }, /does not name this video/],
    [{ videoSha256: sha256('another') }, /belongs to a different video/],
    [{ safeArea: { ...good.safeArea, bottom: 400 } }, /smaller margin than .* needs \(bottom\)/],
    [{ safeArea: undefined }, /smaller margin than .* needs \(top, right, bottom, left\)/],
  ]) {
    save('out/engine-report.json', { ...good, ...change });
    assert.match(found().join('\n'), message);
  }
  save('out/engine-report.json', good);
  save('script.json', { ...script, scenes: script.scenes.map((s) => ({ ...s, narration: `${s.narration} Now.` })) });
  assert.match(found().join('\n'), /the script, plan or images changed/);
  assert.throws(() => { for (const name of ['sheet.jpg', 'cover.jpg']) writeFileSync(join(item, 'out', name), 'x'); prepareQa(root, 'glass-rain'); }, /out of date/);
  save('script.json', script);
  save('render-plan.json', { ...plan, scenes: plan.scenes.map((s) => ({ ...s, layers: [{ type: 'text' }] })) });
  assert.match(found().join('\n'), /the script, plan or images changed/);
  // Taking the engine out of the plan does not get around the report.
  save('render-plan.json', { ...plan, engine: undefined });
  assert.match(found().join('\n'), /textBoxes\.json: missing/);
});
