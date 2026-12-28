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
import { binary, ffmpeg, fingerprint, writeWav } from '../cli/lib/engine.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { describe, loadShortsEngine, renderShorts, sourceHash, translate } from '../cli/lib/shorts-engine.mjs';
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
      { id: 's1', anim: 'tarjeta', parametros: { rotulo: 'GARDEN', texto: 'Seeds sleep' }, voz: [{ toma: 'scene-1', frase: card.narration, pausa: 14400 }] },
      { id: 's2', anim: 'imagen', parametros: { imagen: 'image-2', modo: 'entera', titulo: 'First leaf' }, voz: [{ toma: 'scene-2', frase: photo.narration, pausa: 14400 }] },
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
    ...['stars', 'nebula', 'planet', 'orbit', 'logo', 'camera'].map((type) => [s1(background, { type }, text, caption), `scene s1, layer ${type}: shorts-engine does not draw this layer`]),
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
  assert.match(other.lines[0], /^layer text: VOZ_SIN_SUBTITULO: .*Scene s2 .*both the title and those captions are shown\. To show only the title, write those words in "onScreen", or shorten "title\.seconds"\.$/);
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

test('the music is translated with only the settings the plan gives, and the engine takes its limits', async () => {
  const asset = 'music/calm.wav';
  assert.equal('music' in ask(), false);
  assert.deepEqual([ask({ music: { asset } }).music, ask({ music: { asset } }).request.audio], [asset, { lufs: -14 }]);
  assert.deepEqual(ask({ music: { asset, volume: -20, rise: 0, start: 2.5 } }).request.audio, { lufs: -14, musica: { volumen: -20, subida: 0, desde: 2.5 } });
  // The plan's schema and the engine take the same values, and refuse the next one.
  const file = join(temp(), 'calm.wav');
  writeWav(file, Float32Array.from({ length: 48000 * 2 }, (_, i) => 0.2 * Math.sin(i / 20)), 48000);
  const plan = { id: 'leaf', width: 1080, height: 1920, fps: 30, voice: { provider: 'file' }, scenes: [{ scene: 's1', seconds: 1, layers: LAYERS.s1 }] };
  const schema = loadValidators()['render-plan'];
  const theirs = async (music) => {
    const { request } = ask({ scenes: [card], music });
    try {
      await chequear(request, { palabras: spoken(request), musica: file, ffmpeg: binary() });
      return true;
    } catch (error) {
      if (error.codigo.startsWith('MUSICA_')) return true; // The value is fine, this file is not.
      return false;
    }
  };
  for (const [setting, good, bad] of [['volume', [-40, 0], [-41, 1]], ['rise', [0, 12], [-1, 13]], ['start', [0, 3600], [-1, 3601]]]) {
    for (const [values, fine] of [[good, true], [bad, false]]) {
      for (const value of values) {
        const music = { asset, [setting]: value };
        assert.equal(schema({ ...plan, music }), fine, `schema: ${setting} ${value}`);
        assert.equal(await theirs(music), fine, `engine: ${setting} ${value}`);
      }
    }
  }
  assert.equal(schema({ ...plan, music: { volume: -13 } }), false, 'music with no file');
});

test('music that repeats too often warns once, with what to change, and longer music does not', async () => {
  const warnings = async (seconds, music = {}) => {
    const file = join(temp(), 'calm.wav');
    writeWav(file, Float32Array.from({ length: 48000 * seconds }, (_, i) => 0.2 * Math.sin(i / 20)), 48000);
    const asked = ask({ scenes: [card], music: { asset: 'music/calm.wav', ...music } });
    const said = [];
    // Eleven seconds of voice, so that both files repeat.
    const palabras = { 'scene-1': card.narration.split(' ').map((palabra, i) => ({ palabra, inicio: i * 144000, fin: i * 144000 + 96000 })) };
    await chequear(asked.request, { palabras, musica: file, ffmpeg: binary(), alAvisar: (w) => said.push(w) });
    return said.filter((w) => w.codigo.startsWith('MUSICA_')).map((w) => describe(w, { scenes: [card] }, asked));
  };
  const [line, ...more] = await warnings(2);
  assert.match(line, /^music: MUSICA_REPITE_MUCHO: .*Use at least \d+ s of music: a longer file or a lower "start"\.$/);
  assert.deepEqual(more, []);
  assert.deepEqual(await warnings(8), []);
  assert.equal((await warnings(8, { start: 6 })).length, 1, 'only what is left after "start" repeats');
});

test('a picture out of order says to give it "move" only when its own scene has a still one with "punch"', async () => {
  const { error: ofEngine } = await import(new URL('./errores.mjs', import.meta.resolve('shorts-engine')).href);
  const projectDir = temp();
  mkdirSync(join(projectDir, 'art'));
  writeFileSync(join(projectDir, 'art', 'leaf.png'), createCanvas(1080, 1920).toBuffer('image/png'));
  writeFileSync(join(projectDir, 'art', 'leaf.png.license.json'), '{}');
  const view = { type: 'image', asset: 'art/leaf.png', fit: 'fill', center: { x: 0.5, y: 0.5 } };
  const scenes = [{ ...photo, id: 's1' }, photo];
  // The engine as it refuses a finished video: with the frame, and the times of the scenes in the folder of that try.
  const said = async (at, second, { left = true } = {}) => {
    const asked = ask({ scenes, layers: [[view, { type: 'caption' }], [view, { ...view, ...second }, { type: 'caption' }]] });
    const [line] = await chequear(asked.request, { palabras: spoken(asked.request), imagenes: Object.fromEntries(Object.keys(asked.images).map((name) => [name, join(projectDir, 'art', 'leaf.png')])) });
    const workDir = temp();
    const engine = {
      renderizar: async () => {
        const run = join(workDir, 'vertical', 'corridas', 'one');
        mkdirSync(run, { recursive: true });
        if (left) writeFileSync(join(run, 'linea.json'), JSON.stringify(line));
        throw ofEngine('IMAGEN_ORDEN', { cuadro: line.escenas[at].inicio + 10, fps: 30, corridos: 3 }, 'x');
      },
    };
    return renderShorts(engine, asked, { id: 'leaf', script: { scenes }, projectDir, workDir, takes: ['1.wav', '2.wav'] }).then(() => assert.fail('the engine took it'), (e) => e);
  };
  const advice = /render again\. If it fails again, give the picture that enters with "punch" a "move", which needs "fit": "fill"/;
  const own = await said(1, { transition: 'punch' });
  assert.match(own.message, /\nscene s2: IMAGEN_ORDEN: /);
  assert.match(own.message, advice);
  assert.deepEqual(own.scenes, ['s2']);
  const other = await said(0, { transition: 'punch' });
  assert.match(other.message, /\nscene s1: IMAGEN_ORDEN: /);
  assert.doesNotMatch(other.message, /punch/, 'the one with "punch" is in the other scene');
  for (const second of [{}, { transition: 'punch', move: { type: 'in' } }]) assert.doesNotMatch((await said(1, second)).message, /punch/);
  const unknown = await said(1, { transition: 'punch' }, { left: false });
  assert.match(unknown.message, /\nIMAGEN_ORDEN: /);
  assert.doesNotMatch(unknown.message, /punch/, 'the scene is not known');
});

test('the music needs its license, goes as a file, and its errors use the names of the plan', async () => {
  const projectDir = temp();
  writeFileSync(join(projectDir, 'calm.wav'), 'x');
  const music = { asset: 'calm.wav', start: 90 };
  const asked = ask({ scenes: [card], music });
  const calls = [];
  const engine = {
    renderizar: async (request, options) => {
      calls.push(options.musica);
      throw Object.assign(new Error('x'), { codigo: 'MUSICA_CORTA', campo: 'audio.musica', ingles: 'Leave at least 1 s: lower audio.musica.desde or use a longer file.' });
    },
  };
  const context = { id: 'leaf', script: { scenes: [card] }, projectDir, workDir: 'w', takes: ['1.wav'] };
  await assert.rejects(renderShorts(engine, asked, context), /no license file for calm\.wav/);
  await assert.rejects(renderShorts(engine, { ...asked, music: '../calm.wav' }, context), /path leaves the project/);
  assert.deepEqual(calls, []);
  writeFileSync(join(projectDir, 'calm.wav.license.json'), '{}');
  await assert.rejects(renderShorts(engine, asked, context), (error) => {
    assert.match(error.message, /\nmusic: MUSICA_CORTA: Leave at least 1 s: lower "start" or use a longer file\./);
    // The way out would be refused too, so it says what else it takes.
    assert.match(error.message, /--engine built-in \(it does not have "music": take it out of render-plan\.json first\)/);
    return true;
  });
  assert.deepEqual(calls, [join(projectDir, 'calm.wav')]);
});

test('an engine that is not installed says how to install it', async () => {
  const missing = () => Promise.reject(Object.assign(new Error('x'), { code: 'ERR_MODULE_NOT_FOUND' }));
  await assert.rejects(loadShortsEngine(missing), /shorts-engine is not installed: run "npm ci"/);
});

test('the sheet has the first frame and one per caption, and the cover has no caption', () => {
  const scenes = [{ start: 0, end: 60, captions: [{ start: 0, end: 20 }, { start: 20, end: 50 }] }, { start: 60, end: 90, captions: [] }];
  assert.deepEqual(sheetFrames(scenes), [0, 10, 35, 75]);
  assert.equal(coverFrame(scenes), 55);
  // A title before the captions, a pause between them and a number after them are seen too, from half a second on.
  const alone = [{ start: 0, end: 120, captions: [{ start: 20, end: 40 }, { start: 60, end: 80 }] }];
  assert.deepEqual(sheetFrames(alone, 40), [0, 10, 30, 50, 70, 100]);
  assert.deepEqual(sheetFrames(alone, 41), [0, 30, 70, 100]);
  // A title that leaves is on the cover, whole: its last frame.
  const titled = (titleEnd, ...captions) => [{ start: 0, end: 60, titleEnd, captions: captions.map(([from, to]) => ({ start: from, end: to })) }];
  assert.equal(coverFrame(titled(45, [45, 60])), 44);
  // Captions beside the title: its last frame with none, once it has come in. Without one, as before.
  assert.equal(coverFrame(titled(45, [0, 20], [28, 60])), 27);
  assert.equal(coverFrame(titled(45, [0, 27], [28, 60])), 27, 'one frame is enough');
  assert.equal(coverFrame(titled(45, [0, 28], [28, 60])), 44);
  assert.equal(coverFrame(titled(45, [10, 60])), 9);
  assert.equal(coverFrame(titled(45, [9, 60])), 44, 'it is still coming in');
  assert.equal(coverFrame(titled(45, [10, 60]), 60), 44, 'and longer, in frames, at 60 a second');
  assert.equal(coverFrame([scenes[0], { ...scenes[1], titleEnd: 80 }]), 55, 'only the first scene counts');
  // A caption that stays to the end leaves no frame without one: the last of the scene, never past it.
  assert.equal(coverFrame([{ start: 0, end: 60, captions: [{ start: 0, end: 60 }] }]), 59);
});

const save = (file, data) => writeFileSync(file, JSON.stringify(data));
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

test('the built-in engine refuses music before making anything', async () => {
  const root = demo();
  const file = join(root, 'work', 'glass-rain', 'render-plan.json');
  const plan = { ...JSON.parse(readFileSync(file, 'utf8')), music: { asset: 'music/calm.wav' } };
  PROVIDERS.unused = { synthesize: () => assert.fail('the voice was made for a video that cannot be') };
  for (const [kept, options] of [[{}, {}], [{ engine: 'shorts-engine' }, { engine: 'built-in' }]]) {
    writeFileSync(file, JSON.stringify({ ...plan, ...kept }));
    await assert.rejects(renderItem(root, 'glass-rain', { ...options, tts: 'unused' }), /asks for music \(music\/calm\.wav\), and the built-in engine has none: render with --engine shorts-engine, or take "music" out/);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { ...plan, ...kept });
  }
});

test('another music file, or another setting, makes the report out of date', () => {
  const root = demo();
  const item = join(root, 'work', 'glass-rain');
  const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
  const plan = { ...JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8')), engine: 'shorts-engine', voice: { provider: 'file' }, music: { asset: 'music/calm.wav' } };
  const script = JSON.parse(readFileSync(join(item, 'script.json'), 'utf8'));
  const song = join(root, 'music', 'calm.wav');
  mkdirSync(join(root, 'music'));
  mkdirSync(join(item, 'out'));
  for (const name of ['video.mp4', 'sheet.jpg', 'cover.jpg']) writeFileSync(join(item, 'out', name), 'x');
  writeFileSync(song, 'one song');
  save('render-plan.json', plan);
  save('out/engine-report.json', {
    id: 'glass-rain', engine: 'shorts-engine', engineVersion: '0.1.0', videoSha256: sha256('x'),
    sourceSha256: sourceHash(plan, script, root), safeArea: { top: 250, right: 180, bottom: 440, left: 60 },
  });
  const found = () => checkWork(root, { id: 'glass-rain' }).errors.filter((e) => /engine-report|music|path leaves/.test(e)).join('\n');
  assert.match(found(), /music "music\/calm\.wav" has no license file with "license" and "source"/);
  writeFileSync(`${song}.license.json`, JSON.stringify({ license: 'CC0-1.0' }));
  assert.match(found(), /has no license file/, 'a license with no source');
  writeFileSync(`${song}.license.json`, JSON.stringify({ license: 'CC0-1.0', source: 'made by this test' }));
  assert.equal(found(), '');
  const stale = /the script, plan, images or music changed/;
  writeFileSync(song, 'another song');
  assert.match(found(), stale);
  assert.throws(() => prepareQa(root, 'glass-rain'), stale);
  rmSync(song);
  assert.match(found(), stale);
  writeFileSync(song, 'one song');
  assert.equal(found(), '');
  save('render-plan.json', { ...plan, music: { ...plan.music, volume: -20 } });
  assert.match(found(), stale);
  // Reported, not a crash.
  save('render-plan.json', { ...plan, music: { asset: '../calm.wav' } });
  assert.match(found(), /path leaves the project/);
});

// Layers both engines draw.
const simple = (plan) => plan.scenes.map((s) => ({ ...s, layers: [{ type: 'background' }, { type: 'text' }, { type: 'caption' }] }));

test('what is refused before starting leaves the previous video as it was', async () => {
  const root = demo();
  const item = join(root, 'work', 'glass-rain');
  const plan = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
  mkdirSync(join(item, 'out'));
  writeFileSync(join(item, 'out', 'video.mp4'), 'the approved video');
  PROVIDERS.unused = { synthesize: () => assert.fail('the voice was made for a video that cannot be') };
  const picture = [{ type: 'image', asset: 'art/leaf.png' }, { type: 'text' }, { type: 'caption' }];
  const pictures = plan.scenes.map((s) => ({ ...s, layers: picture }));
  for (const [change, options, message] of [
    [{ engine: 'shorts-engine', scenes: simple(plan), music: { asset: 'music/calm.wav' } }, { engine: 'built-in' }, /the built-in engine has none/],
    [{}, { engine: 'shorts-engine' }, /shorts-engine does not draw this layer/],
    [{ scenes: simple(plan), voice: { provider: 'silent' } }, { engine: 'shorts-engine' }, /needs a real voice/],
    [{ scenes: simple(plan), music: { asset: 'music/calm.wav' } }, { engine: 'shorts-engine' }, /no license file for music\/calm\.wav/],
    [{ scenes: pictures }, { engine: 'shorts-engine' }, /no license file for art\/leaf\.png/],
    [{ engine: 'shorts-engine', scenes: pictures }, { engine: 'built-in' }, /no license file for art\/leaf\.png/],
  ]) {
    writeFileSync(join(item, 'render-plan.json'), JSON.stringify({ ...plan, voice: { provider: 'unused' }, ...change }));
    const before = checkWork(root, { id: 'glass-rain' }).errors;
    await assert.rejects(renderItem(root, 'glass-rain', options), (error) => message.test(error.message) && /is still the previous video/.test(error.message), String(message));
    assert.deepEqual(checkWork(root, { id: 'glass-rain' }).errors, before, String(message));
    assert.equal(existsSync(join(root, '.render-pending')), false, String(message));
  }
  // An engine that is not installed, and a voice module that does not load.
  mkdirSync(join(root, 'tts'), { recursive: true });
  writeFileSync(join(root, 'tts', 'torn.mjs'), 'export const = ;');
  writeFileSync(join(root, 'tts', 'empty.mjs'), 'export const name = 1;');
  const load = () => Promise.reject(Object.assign(new Error('x'), { code: 'ERR_MODULE_NOT_FOUND' }));
  for (const [change, options, message] of [
    [{ scenes: simple(plan) }, { engine: 'shorts-engine', load }, /shorts-engine is not installed/],
    [{}, { tts: 'torn' }, /voice "torn": its module, tts\/torn\.mjs, does not load: .*Unexpected token/],
    [{}, { tts: 'empty' }, /tts\/empty\.mjs must export synthesize/],
  ]) {
    writeFileSync(join(item, 'render-plan.json'), JSON.stringify({ ...plan, voice: { provider: 'unused' }, ...change }));
    const before = checkWork(root, { id: 'glass-rain' }).errors;
    await assert.rejects(renderItem(root, 'glass-rain', options), (error) => message.test(error.message) && /is still the previous video/.test(error.message), String(message));
    assert.deepEqual(checkWork(root, { id: 'glass-rain' }).errors, before, String(message));
    assert.equal(existsSync(join(root, '.render-pending')), false, String(message));
  }
  writeFileSync(join(item, 'render-plan.json'), JSON.stringify({ ...plan, voice: { provider: 'unused' }, engine: 'shorts-engine', scenes: pictures }));
  // The license is there and the file is not.
  mkdirSync(join(root, 'art'));
  writeFileSync(join(root, 'art', 'leaf.png.license.json'), '{}');
  await assert.rejects(renderItem(root, 'glass-rain', { engine: 'built-in' }), /no such file: art\/leaf\.png/);
  assert.equal(existsSync(join(root, '.render-pending')), false);
});

test('a file that changes while the video is being made fails the render', async () => {
  const root = demo();
  const item = join(root, 'work', 'glass-rain');
  const plan = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
  const files = { 'music/calm.wav': 'one song', 'art/leaf.png': 'one picture' };
  for (const [asset, bytes] of Object.entries(files)) {
    mkdirSync(join(root, asset, '..'), { recursive: true });
    writeFileSync(join(root, asset), bytes);
    writeFileSync(join(root, `${asset}.license.json`), '{}');
  }
  save(join(item, 'render-plan.json'), {
    ...plan, music: { asset: 'music/calm.wav' }, scenes: plan.scenes.map((s) => ({ ...s, layers: [{ type: 'image', asset: 'art/leaf.png' }, { type: 'caption' }] })),
  });
  PROVIDERS.tone = { synthesize: () => ({ samples: new Float32Array(2400), sampleRate: 24000 }) };
  const film = join(root, 'film.mp4');
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30:d=0.2', '-pix_fmt', 'yuv420p', film]);
  // An engine that is done with the files when "touch" changes one.
  const load = (touch) => async () => ({
    chequear: async () => [], // these files are not real pictures
    async renderizar({ escenas }, { trabajo }) {
      mkdirSync(trabajo, { recursive: true });
      cpSync(film, join(trabajo, 'salida.mp4'));
      save(join(trabajo, 'linea.json'), { escenas: escenas.map(() => ({ inicio: 0, fin: 6, subtitulos: [] })) });
      touch();
      return { version: '9.9.9', salidas: [{ mp4: join(trabajo, 'salida.mp4') }] };
    },
  });
  const make = (touch) => renderItem(root, 'glass-rain', { engine: 'shorts-engine', tts: 'tone', load: load(touch) });
  await make(() => {});
  const report = readFileSync(join(item, 'out', 'engine-report.json'), 'utf8');
  for (const [asset, bytes] of Object.entries(files)) {
    await assert.rejects(make(() => writeFileSync(join(root, asset), 'another')), new RegExp(`${asset} changed while the video was being made: render again`));
    assert.equal(readFileSync(join(item, 'out', 'engine-report.json'), 'utf8'), report);
    writeFileSync(join(root, asset), bytes);
  }
});

test('a failed render that only changes the engine leaves the old video refused, both ways', async () => {
  PROVIDERS.broken = { synthesize: () => { throw new Error('no voice today'); } };
  for (const [from, to] of [[undefined, 'shorts-engine'], ['shorts-engine', 'built-in']]) {
    const root = demo();
    const item = join(root, 'work', 'glass-rain');
    const plan = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
    writeFileSync(join(item, 'render-plan.json'), JSON.stringify({ ...plan, ...(from ? { engine: from } : {}), voice: { provider: 'broken' }, scenes: simple(plan) }));
    mkdirSync(join(item, 'out'), { recursive: true });
    writeFileSync(join(item, 'out', 'video.mp4'), 'the previous video');
    const refused = () => checkWork(root, { id: 'glass-rain' }).errors.some((e) => e.includes(UNFINISHED));
    // The engine it already has is no change, so that failure leaves no word.
    await assert.rejects(renderItem(root, 'glass-rain', { engine: from ?? 'built-in' }), /is still the previous video/);
    assert.equal(refused(), false, `${from} again`);
    await assert.rejects(renderItem(root, 'glass-rain', { engine: to }), /no voice today/);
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
