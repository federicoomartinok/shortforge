// The channel's "style" in shortforge.config.yaml: what is accepted, what the engine is
// asked for, how its errors read, and what "check" says when it changes later.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chequear } from 'shorts-engine';
import { parse } from 'yaml';
import { checkWork } from '../cli/lib/check.mjs';
import { sha256 } from '../cli/lib/hash.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { describe, locate, translate } from '../cli/lib/shorts-engine.mjs';
import { loadStyle, styleChanges, styleFor, styleRecord } from '../cli/lib/style.mjs';
import { recording } from './fixtures/tone-voice.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-style-'));
after(() => rmSync(root, { recursive: true, force: true }));
const FONT = fileURLToPath(new URL('../engine/fonts/Inter-Variable.ttf', import.meta.url));
const config = (text) => writeFileSync(join(root, 'shortforge.config.yaml'), text);
const styled = (style) => { config(JSON.stringify({ style })); return loadStyle(root); };
const photo = join(root, 'leaf.png');
before(() => {
  const art = createCanvas(1080, 1920);
  const ctx = art.getContext('2d');
  ctx.fillStyle = '#0b3d2e';
  ctx.fillRect(0, 0, 1080, 1920);
  writeFileSync(photo, art.toBuffer('image/png'));
  writeFileSync(`${photo}.license.json`, JSON.stringify({ license: 'CC0-1.0', source: 'made by this test' }));
  mkdirSync(join(root, 'fonts'));
  copyFileSync(FONT, join(root, 'fonts', 'Brand.ttf'));
  copyFileSync(FONT, join(root, 'fonts', 'Brand.OTF'));
  writeFileSync(join(root, 'fonts', 'broken.ttf'), 'not a font');
  writeFileSync(join(root, 'fonts', 'Brand.woff2'), 'x');
});

const scene = { id: 's1', narration: 'It takes six hundred days.', label: 'IT TAKES', onScreen: 'in the shade', number: { value: 640 }, visual: 'v' };
const image = { type: 'image', asset: 'leaf.png' };
const [number, label, text, caption] = ['number', 'label', 'text', 'caption'].map((type) => ({ type }));
const ask = (style, { layers = [image, text, caption], look, scenes = [scene] } = {}) => translate({
  id: 'leaf', script: { language: 'en', scenes }, layers: scenes.map(() => layers), fps: 24, lufs: -14, voice: 'file',
  safeArea: { top: 250, right: 180, bottom: 440, left: 60 }, look, style,
});
/** The request as renderShorts sends it, with the font as a file. */
const sent = (asked) => (asked.font ? { ...asked.request, estilo: { ...asked.request.estilo, letra: locate(asked, root).letter } } : asked.request);
/** What the engine itself says of it, with no rendering: null when it takes it. */
async function theirs(asked, alAvisar) {
  const palabras = Object.fromEntries(asked.request.escenas.map(({ voz: [{ toma, frase }] }) => [toma, frase.split(' ').map((palabra, i) => ({ palabra, inicio: i * 24000, fin: i * 24000 + 20000 }))]));
  try {
    await chequear(sent(asked), { alAvisar, palabras, imagenes: Object.fromEntries(Object.keys(asked.images).map((name) => [name, photo])) });
    return null;
  } catch (error) {
    return (error.errores ?? [error]).map((e) => describe(e, { scenes: [scene] }, asked)).join('\n');
  }
}

// Each setting, what the engine is asked for, and the values just outside its limits.
const FIELDS = [
  [{ size: 'small' }, { tamano: 'chico' }], [{ size: 'normal' }, { tamano: 'normal' }], [{ size: 'large' }, { tamano: 'grande' }],
  [{ colors: { text: '#FFE0a0' } }, { colores: { texto: '#FFE0a0' } }], [{ colors: { outline: '#101010' } }, { colores: { contorno: '#101010' } }],
  [{ colors: { highlight: '#FFB000' } }, { colores: { resaltado: '#FFB000' } }], [{ colors: { background: '#203040' } }, { colores: { fondo: '#203040' } }],
  [{ entrance: 'punch' }, { entrada: 'golpe' }], [{ entrance: 'soft' }, { entrada: 'suave' }],
  [{ highlightSpoken: false }, { resaltar: false }], [{ highlightSpoken: true }, { resaltar: true }],
  [{ captions: { position: 62 } }, { lugar: 62 }],
  [{ title: { seconds: 0.5 } }, { titulo: { dura: 0.5 } }], [{ title: { seconds: 60 } }, { titulo: { dura: 60 } }], [{ title: { seconds: 'scene' } }, { titulo: { dura: 'escena' } }],
];

test('each setting of the style reaches the engine, which takes it', async () => {
  for (const [style, asked] of FIELDS) {
    const made = ask(styled(style));
    assert.deepEqual(made.request.estilo, asked, JSON.stringify(style));
    assert.equal(await theirs(made), null, JSON.stringify(style));
  }
  const counted = ask(styled({ countUp: true, captions: { words: 2, lines: 1 } }), { layers: [image, number, label, caption] }).request;
  assert.equal(counted.escenas[0].parametros.contar, true);
  assert.deepEqual(counted.escenas[0].subtitulos, { palabras: 2, renglones: 1 });
  for (const font of ['fonts/Brand.ttf', 'fonts/Brand.OTF']) {
    const made = ask(styled({ font }));
    assert.equal(sent(made).estilo.letra, resolve(root, font));
    assert.equal(await theirs(made), null, font);
  }
});

test('a wrong value is refused with the name of its setting, and the engine refuses it too', async () => {
  const wrong = [
    [{ size: 'huge' }, 'style.size must be small or normal or large', { tamano: 'huge' }],
    [{ colors: { text: 'white' } }, 'style.colors.text must be # and six digits', { colores: { texto: 'white' } }],
    [{ colors: { outline: '#FFF' } }, 'style.colors.outline must be # and six digits', { colores: { contorno: '#FFF' } }],
    [{ colors: { highlight: '#1234567' } }, 'style.colors.highlight must be # and six digits', { colores: { resaltado: '#1234567' } }],
    [{ colors: { background: '#12345G' } }, 'style.colors.background must be # and six digits', { colores: { fondo: '#12345G' } }],
    [{ entrance: 'slide' }, 'style.entrance must be punch or soft', { entrada: 'slide' }],
    [{ highlightSpoken: 'no' }, 'style.highlightSpoken must be boolean', { resaltar: 'no' }],
    [{ captions: { position: 100.1 } }, 'style.captions.position must be <= 100', { lugar: 100.1 }],
    [{ captions: { position: -0.1 } }, 'style.captions.position must be >= 0', { lugar: -0.1 }],
    [{ title: { seconds: 0.4 } }, 'style.title.seconds must be a number from 0.5 to 60 or "scene"', { titulo: { dura: 0.4 } }],
    [{ title: { seconds: 60.1 } }, 'style.title.seconds must be a number from 0.5 to 60 or "scene"', { titulo: { dura: 60.1 } }],
  ];
  for (const [style, message, estilo] of wrong) {
    assert.throws(() => styled(style), (error) => error.message.includes(`shortforge.config.yaml: ${message}`), message);
    const made = ask({});
    assert.notEqual(await theirs({ ...made, request: { ...made.request, estilo } }), null, `the engine took ${JSON.stringify(estilo)}`);
  }
  for (const [style, message] of [
    [{ captions: { words: 21 } }, 'style.captions.words must be <= 20'], [{ captions: { words: 0 } }, 'style.captions.words must be >= 1'],
    [{ captions: { lines: 5 } }, 'style.captions.lines must be <= 4'], [{ captions: { lines: 0 } }, 'style.captions.lines must be >= 1'],
    [{ captions: {} }, 'style.captions is empty'], [{ countUp: 1 }, 'style.countUp must be boolean'],
    [{ colour: '#FFFFFF' }, 'style has an unknown setting "colour" (known: font, size,'],
    [{ colors: { title: '#FFFFFF' } }, 'style.colors has an unknown setting "title" (known: text, outline, highlight, background)'],
    [{ captions: { height: 3 } }, 'style.captions has an unknown setting "height"'],
    ['neutral', 'style must be object'], [false, 'style must be object'], [['large'], 'style must be object'],
  ]) assert.throws(() => styled(style), (error) => error.message.includes(`shortforge.config.yaml: ${message}`), message);
  assert.doesNotThrow(() => styled({ captions: { words: 20, lines: 4, position: 0 } }));
  assert.doesNotThrow(() => styled({ captions: { words: 1, lines: 1, position: 100 } }));
  assert.throws(() => styled({ size: 'huge', entrance: 'slide' }), /style\.size.*\n.*style\.entrance/, 'all of them at once');
});

test('a color without quotes, which YAML reads as a comment, says so', () => {
  config('style:\n  colors:\n    text: #FFFFFF\n');
  assert.throws(() => loadStyle(root), /style\.colors\.text must be .* in quotes.*without the quotes, YAML takes it as a comment/);
  config('style:\n');
  assert.deepEqual(loadStyle(root), {});
});

test('the font must be a .ttf or .otf file inside the project', () => {
  writeFileSync(join(root, '..', 'sf-style-outside.ttf'), 'x');
  try {
    for (const [font, message] of [
      ['../sf-style-outside.ttf', /style\.font: path leaves the project: .*Copy the font into the project/],
      [FONT, /style\.font: path leaves the project/],
      ['fonts/Brand.woff2', /style\.font must be a \.ttf or \.otf file/], ['', /style\.font must be a \.ttf/], [3, /style\.font must be a \.ttf/],
      ['fonts/none.ttf', /style\.font: no such file: fonts\/none\.ttf/],
    ]) assert.throws(() => styled({ font }), message, String(font));
  } finally {
    rmSync(join(root, '..', 'sf-style-outside.ttf'));
  }
});

test('the plan wins over the channel, field by field', () => {
  const channel = { size: 'large', captions: { words: 5, lines: 2, position: 40 }, title: { seconds: 2 }, countUp: true };
  const layers = [image, number, label, caption];
  const asked = (look, own = layers) => ask(channel, { layers: own, look }).request;
  const all = asked({ captions: { words: 2 }, title: { seconds: 'scene' }, countUp: false });
  assert.deepEqual(all.estilo, { tamano: 'grande', lugar: 40, titulo: { dura: 'escena' } });
  assert.deepEqual(all.escenas[0].subtitulos, { palabras: 2, renglones: 2 });
  assert.equal(all.escenas[0].parametros.contar, false);
  assert.equal(asked({ captions: { position: 55 } }).estilo.lugar, 55);
  assert.deepEqual(asked({}).escenas[0].subtitulos, { palabras: 5, renglones: 2 });
  assert.deepEqual(asked({ captions: { words: 2 } }, [image, number, label, { type: 'caption', words: 7 }]).escenas[0].subtitulos, { palabras: 7, renglones: 2 }, 'and the scene over both');
  assert.deepEqual(styleFor(channel, { captions: { words: 2, position: 1 }, countUp: false }), { size: 'large', title: { seconds: 2 }, captions: { lines: 2 } });
});

test('without a style, or with the shipped files, the engine is asked for the same as before', () => {
  const usual = ask(undefined).request;
  assert.equal('estilo' in usual, false);
  for (const file of ['../templates/shortforge.config.yaml', '../shortforge.config.example.yaml']) {
    const shipped = readFileSync(new URL(file, import.meta.url), 'utf8');
    config(shipped);
    assert.deepEqual(ask(loadStyle(root)).request, usual, file);
    // The commented example, once uncommented, is a valid style that changes nothing drawn.
    const example = shipped.match(/^# style:\n(?:#  .*\n)+/m)?.[0].replace(/^# /gm, '');
    assert.ok(parse(example)?.style.colors, file);
    config(example);
    assert.deepEqual(Object.keys(loadStyle(root)), ['size', 'colors'], file);
  }
  assert.deepEqual(ask({ colors: {} }).request, usual);
});

test('the way out of a refused scene names only what the plan has', () => {
  assert.throws(() => ask({ countUp: true, captions: { words: 2 } }, { layers: [text] }), (error) => !/countUp|captions/.test(error.message.split('--engine')[1]));
});

test('the engine\'s errors about the style name the setting and the file to change', async () => {
  const errors = async (style, options) => theirs(ask(styled(style), options));
  const at = (name, code) => new RegExp(`^shortforge\\.config\\.yaml, style\\.${name}: ${code}: `, 'm');
  assert.match(await errors({ colors: { text: '#202020' } }), at('colors.text', 'COLOR_SIN_CONTRASTE'));
  assert.match(await errors({ colors: { text: '#202020' } }), /or change "style\.colors\.outline"\./);
  assert.match(await errors({ colors: { highlight: '#202020' } }), at('colors.highlight', 'COLOR_SIN_CONTRASTE'));
  assert.match(await errors({ colors: { highlight: '#FEFEFE' } }), at('colors.highlight', 'COLOR_IGUAL'));
  assert.match(await errors({ font: 'fonts/broken.ttf' }), at('font', 'LETRA_ILEGIBLE'));
  const greek = { ...scene, narration: 'It takes 日 days.' };
  assert.match(await errors({ font: 'fonts/Brand.ttf' }, { scenes: [greek] }), /^scene s1.*GLIFO_FALTA: .*Your font cannot display.*or choose another "style\.font" in shortforge\.config\.yaml\./);
  const gone = ask(styled({ font: 'fonts/Brand.ttf' }));
  assert.match(await theirs({ ...gone, font: 'fonts/gone.ttf' }), /style\.font: LETRA_FALTA: Cannot find the font gone\.ttf\. Put it in the project or correct "style\.font"\./);
  // The same setting, from the channel or from the plan.
  assert.match(await errors({ captions: { position: 99 } }), /LUGAR_FUERA: .*Set "style\.captions\.position" in shortforge\.config\.yaml from \d+ to \d+\./);
  assert.doesNotMatch(await errors({ captions: { position: 99 } }), /estilo/);
  assert.match(await errors({ captions: { position: 40 } }, { look: { captions: { position: 99 } } }), /Set "captions\.position" from \d+ to \d+\./);
});

test('a warning or an error caused by a value of the channel sends to the channel, and one of the plan to the plan', () => {
  const said = (codigo, ingles, asked) => describe({ codigo, ingles, escena: 's1' }, { scenes: [scene] }, asked);
  const [title, words, count] = ['remove estilo.titulo to let', 'Lower subtitulos.palabras.', 'Move en earlier or remove contar'];
  const channel = { title: { seconds: 'scene' }, captions: { words: 9 }, countUp: true };
  const mine = ask(channel, { layers: [image, number, label, caption] });
  assert.match(said('TITULO_CON_SUBTITULOS', title, mine), /remove "style\.title" from shortforge\.config\.yaml to let/);
  assert.match(said('SOLAPE', words, mine), /Lower "style\.captions\.words" in shortforge\.config\.yaml\./);
  assert.match(said('CUENTA_SIN_LUGAR', count, mine), /remove "style\.countUp" from shortforge\.config\.yaml/);
  assert.match(describe({ codigo: 'TEXTO_DESBORDA', ingles: 'x', escena: 's1', id: 'numero' }, { scenes: [scene] }, mine), /taking "style\.countUp" out of shortforge\.config\.yaml/);
  const plans = ask(channel, { layers: [image, number, label, caption], look: channel });
  assert.match(said('TITULO_CON_SUBTITULOS', title, plans), /remove "title" from render-plan\.json to let/);
  assert.match(said('SOLAPE', words, plans), /Lower "words"\./);
  assert.match(said('CUENTA_SIN_LUGAR', count, plans), /remove "countUp"/);
  const scenes = ask(channel, { layers: [image, number, label, { type: 'caption', words: 9 }] });
  assert.match(said('SOLAPE', words, scenes), /Lower "words"\./, 'the scene has its own');
});

test('the record of a style knows what changed, and a font only by what is in it', () => {
  const record = (style, look = {}) => styleRecord(styled(style), look, root);
  const before = record({ font: 'fonts/Brand.ttf', size: 'large', colors: { text: '#FFFFFF' } });
  assert.equal(before.fontSha256, sha256(readFileSync(FONT)));
  assert.deepEqual(styleChanges(before, record({ colors: { text: '#FFFFFF' }, size: 'large', font: 'fonts/Brand.OTF' })), []);
  assert.deepEqual(styleChanges(before, record({ font: 'fonts/broken.ttf', size: 'small', colors: { highlight: '#FFB000' } })), ['colors.highlight', 'colors.text', 'font', 'size']);
  assert.deepEqual(styleChanges(before, record({})), ['colors.text', 'font', 'size']);
  assert.deepEqual(record({ countUp: true }, { countUp: false }), {}, 'what the plan says is not the channel\'s');
});

test('a changed style only gives a note on the video made before, and the next render takes it', async (t) => {
  const dir = join(root, 'work', 'leaf');
  mkdirSync(dir, { recursive: true });
  const save = (name, data) => writeFileSync(join(dir, name), JSON.stringify(data));
  const read = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  save('state.json', { id: 'leaf', step: 'scripted', owner: null, blocked: null, updatedAt: '2026-01-15T12:00:00Z', evidence: { step: 'scripted', kind: 'check', ref: 'none' } });
  save('research.json', { id: 'leaf', facts: [{ id: 'f1', claim: 'c', status: 'unverified' }] });
  const { number: _, label: __, ...plain } = scene;
  save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ ...plain, narration: 'Seeds sleep until spring.' }] });
  save('render-plan.json', { id: 'leaf', width: 1080, height: 1920, fps: 24, voice: { provider: 'silent' }, captions: { lines: 1 }, scenes: [{ scene: 's1', seconds: 1, layers: [image, text, caption] }] });
  const voice = join(root, 'voice.wav');
  recording(voice, [{ narration: 'Seeds sleep until spring.' }]);
  copyFileSync(FONT, join(root, 'fonts', 'mine.ttf'));
  const notes = () => {
    const { errors, notes: all } = checkWork(root, { id: 'leaf' });
    assert.deepEqual(errors.filter((e) => /engine-report/.test(e)), []);
    return all.filter((n) => /style/.test(n));
  };
  // The real engine, keeping what it is sent.
  const real = await import('shorts-engine');
  const requests = [];
  const kept = join(root, 'kept');
  mkdirSync(kept);
  const load = async () => ({
    ...real,
    renderizar: async (request, options) => {
      requests.push(request);
      const made = await real.renderizar(request, options);
      // Where the times of the scenes are looked for when the engine refuses the finished video.
      assert.equal(dirname(dirname(resolve(made.salidas[0].mp4))), resolve(options.trabajo, 'vertical', 'corridas'));
      for (const [from, to] of [[made.salidas[0].mp4, 'video.mp4'], [join(dirname(made.salidas[0].mp4), 'linea.json'), 'linea.json']]) copyFileSync(from, join(kept, to));
      return made;
    },
  });
  const make = (how = load) => renderItem(root, 'leaf', { engine: 'shorts-engine', audio: voice, load: how });
  const said = t.mock.method(console, 'warn', () => {});

  styled({ size: 'large', font: 'fonts/mine.ttf', captions: { lines: 2, position: 60 } });
  await make();
  assert.deepEqual(requests[0].estilo, { tamano: 'grande', lugar: 60, letra: join(root, 'fonts', 'mine.ttf') });
  assert.deepEqual(read('out/engine-report.json').style, { font: 'fonts/mine.ttf', size: 'large', captions: { position: 60 }, fontSha256: sha256(readFileSync(FONT)) });
  assert.deepEqual(read('render-plan.json').captions, { lines: 1 }, 'the plan keeps only what is its own');
  assert.deepEqual(notes(), []);
  assert.deepEqual(said.mock.calls.map((c) => c.arguments[0]).filter((line) => /built-in engine does not use/.test(line)), [], 'this engine does use it');

  // The font is saved over while the engine works: here one that gives the video made before.
  const before = read('out/engine-report.json');
  const meddle = async () => ({
    chequear: real.chequear,
    renderizar: async () => {
      copyFileSync(join(kept, 'video.mp4'), join(kept, 'again.mp4'));
      writeFileSync(join(root, 'fonts', 'mine.ttf'), 'another font');
      return { version: 'x', salidas: [{ mp4: join(kept, 'again.mp4') }] };
    },
  });
  await assert.rejects(make(meddle), /fonts\/mine\.ttf changed while the video was being made: render again/);
  assert.deepEqual(read('out/engine-report.json'), before, 'the video there is still the previous one');
  copyFileSync(FONT, join(root, 'fonts', 'mine.ttf'));

  // The font's file, then a setting, then a style that cannot be read.
  writeFileSync(join(root, 'fonts', 'mine.ttf'), Buffer.concat([readFileSync(FONT), Buffer.from([0])]));
  assert.match(notes().join(), /^work\/leaf: the channel's style changed after this video was made \(font\): the video is still good/);
  styled({ size: 'small', captions: { lines: 4, position: 60 } });
  assert.match(notes().join(), /\(font, size\)/, 'the lines are the plan\'s');
  writeFileSync(join(root, 'shortforge.config.yaml'), 'style: { size: huge }\n');
  assert.match(notes().join(), /cannot tell whether the channel's style changed.*style\.size/);

  await assert.rejects(make(), /style\.size must be/);
  assert.equal(requests.length, 1, 'refused before rendering');
  styled({ size: 'small' });
  await make();
  assert.deepEqual(requests[1].estilo, { tamano: 'chico' });
  assert.deepEqual(notes(), []);
  // A report from before there were styles.
  const { style, ...old } = read('out/engine-report.json');
  save('out/engine-report.json', old);
  assert.match(notes().join(), /\(size\)/);
  config('');
  assert.deepEqual(notes(), []);
});

test('the built-in engine renders without the style and says it in one line', async (t) => {
  const dir = join(root, 'work', 'plain');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'script.json'), JSON.stringify({ id: 'plain', title: 'Leaf', language: 'en', scenes: [{ id: 's1', narration: 'Seeds sleep.', visual: 'v' }] }));
  const said = t.mock.method(console, 'warn', () => {});
  const warned = () => said.mock.calls.splice(0).map(({ arguments: [line] }) => line).filter((line) => /style/.test(line));
  styled({ size: 'large', countUp: true });
  await renderItem(root, 'plain', {});
  assert.deepEqual(warned(), ['warning: the built-in engine does not use "style" of shortforge.config.yaml: this video comes out with its usual look']);
  config('');
  said.mock.resetCalls();
  await renderItem(root, 'plain', {});
  assert.deepEqual(said.mock.calls.map(({ arguments: [line] }) => line).filter((line) => /style/.test(line)), []);
});
