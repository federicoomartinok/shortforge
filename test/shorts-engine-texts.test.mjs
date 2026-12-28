// The number, the credit, the pauses and the times of the words with shorts-engine:
// what is asked for, what is refused, and one short video made for real.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chequear } from 'shorts-engine';
import { checkWork } from '../cli/lib/check.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { describe, renderShorts, sourceHash, translate } from '../cli/lib/shorts-engine.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-shorts-texts-'));
after(() => rmSync(root, { recursive: true, force: true }));
const photo = join(root, 'leaf.png');
before(() => {
  const art = createCanvas(1080, 1920);
  const ctx = art.getContext('2d');
  ctx.fillStyle = '#0b3d2e';
  ctx.fillRect(0, 0, 1080, 1920);
  writeFileSync(photo, art.toBuffer('image/png'));
  writeFileSync(`${photo}.license.json`, JSON.stringify({ license: 'CC0-1.0', source: 'made by this test' }));
});

const scene = { id: 's1', narration: 'It takes six hundred days.', label: 'IT TAKES', onScreen: 'in the shade', note: 'Illustration', number: { value: 640 }, visual: 'v' };
const image = { type: 'image', asset: 'leaf.png' };
const [number, label, text, note, caption] = ['number', 'label', 'text', 'note', 'caption'].map((type) => ({ type }));
const ask = (layers, { scenes = [scene], ...more } = {}) => translate({
  id: 'leaf', script: { language: 'en', scenes }, layers: scenes.map(() => layers), fps: 24, lufs: -14, voice: 'file',
  safeArea: { top: 250, right: 180, bottom: 440, left: 60 }, ...more,
});
const shown = (...args) => ask(...args).request.escenas[0];
/** What the engine itself says of a translation, with no rendering. */
const theirs = ({ request, images }, alAvisar) => chequear(request, {
  alAvisar,
  palabras: Object.fromEntries(request.escenas.map(({ voz: [{ toma, frase }] }) => [toma, frase.split(' ').map((palabra, i) => ({ palabra, inicio: i * 24000, fin: i * 24000 + 20000 }))])),
  imagenes: Object.fromEntries(Object.keys(images).map((name) => [name, photo])),
});
const plan = (layers, more = {}) => ({ id: 'leaf', width: 1080, height: 1920, fps: 24, voice: { provider: 'file' }, scenes: [{ scene: 's1', seconds: 1, layers, ...more }] });

test('a number is translated with its label, the line below and the credit, and the engine takes it', async () => {
  assert.deepEqual([shown([image, number, label, caption]).anim, shown([image, number, label, caption]).parametros], ['dato', { imagen: 'image-1', modo: 'entera', etiqueta: 'IT TAKES', valor: 640 }]);
  const scenes = [{ ...scene, number: { value: 1930.5, prefix: '≈ ', suffix: ' °C', decimals: 1 } }];
  const all = ask([image, { ...image, at: '@days.' }, { ...number, at: '@six' }, label, text, note, caption], { scenes });
  assert.deepEqual(all.request.escenas[0].parametros, {
    planos: [{ imagen: 'image-1', modo: 'entera' }, { imagen: 'image-1', modo: 'entera', en: '@days.' }],
    etiqueta: 'IT TAKES', valor: 1930.5, prefijo: '≈ ', sufijo: ' °C', decimales: 1, detalle: 'in the shade', en: '@six', fuente: 'Illustration',
  });
  const [line] = await theirs(ask([image, { ...image, at: 1.5 }, { ...number, at: '@six' }, label, text, note, caption], { scenes }));
  // "six" is said one second in.
  assert.equal(line.escenas[0].parametros.en, 24);
  assert.equal(shown([image, { ...number, at: 'end-0.5' }, label, caption]).parametros.en, 'fin-0.5');
});

test('the number takes the same limits in the script and in the engine', async () => {
  const schema = loadValidators().script;
  for (const [value, fine] of [
    [{ value: 0 }, true], [{ value: -1e12 }, true], [{ value: 1e12 }, true], [{ value: 1.1e12 }, false], [{ value: '640' }, false],
    [{ value: 1, decimals: 0 }, true], [{ value: 1, decimals: 3 }, true], [{ value: 1, decimals: 4 }, false], [{ value: 1, decimals: -1 }, false],
  ]) {
    const scenes = [{ ...scene, number: value }];
    const named = JSON.stringify(value);
    assert.equal(schema({ id: 'leaf', title: 't', language: 'en', scenes }), fine, `schema: ${named}`);
    // The engine takes a text as well, which the script says with "onScreen".
    if (fine) await theirs(ask([image, number, label, caption], { scenes }));
    else if (typeof value.value === 'number') await assert.rejects(theirs(ask([image, number, label, caption], { scenes })), undefined, `engine: ${named}`);
  }
  assert.equal(schema({ id: 'leaf', title: 't', language: 'en', scenes: [{ ...scene, number: { suffix: '%' } }] }), false, 'a number with no value');
});

test('a number shows the decimals of its value, and one with more than the engine draws is refused', async () => {
  const drawn = (value) => shown([image, number, label, caption], { scenes: [{ ...scene, number: value }] }).parametros.decimales;
  for (const [value, decimals] of [[4.7, 1], [3.8, 1], [0.4, 1], [-0.25, 2], [1930.125, 3], [0.001, 3], [640, undefined], [0, undefined], [1e12, undefined]]) {
    assert.equal(drawn({ value }), decimals, String(value));
  }
  assert.equal(drawn({ value: 4.7, decimals: 0 }), 0, 'rounded because the script says so');
  assert.equal(drawn({ value: 5, decimals: 2 }), 2);
  for (const value of [0.1234, 1930.0001, 1e-7]) {
    assert.throws(() => drawn({ value }), (error) => error.message.includes(`scene s1, layer number: shorts-engine draws up to 3 decimals, and ${value} has more`), String(value));
  }
  // What the engine writes in the end.
  const [line] = await theirs(ask([image, number, label, caption], { scenes: [{ ...scene, narration: 'It takes four point seven days.', number: { value: 4.7 } }] }));
  assert.equal(line.escenas[0].subtitulos.map((c) => c.texto).join(' '), 'It takes days.', 'the engine takes it as the 4.7 the voice says');
});

test('a number counts up inside the safe area, and one that does not fit gets the advice to take "countUp" out', async () => {
  const asking = (value, look) => {
    const one = { ...scene, number: { value } };
    return [ask([image, number, label, caption], { scenes: [one], look, fps: 30 }), { scenes: [one] }];
  };
  const errors = async (...args) => {
    const [asked, script] = asking(...args);
    return theirs(asked).then(() => [], (error) => (error.errores ?? [error]).map((e) => describe(e, script, asked)));
  };
  for (const value of [3000, 384400]) {
    const [line] = await theirs(asking(value, { countUp: true })[0]);
    const seen = line.composicion.escenas[0].textos.filter((t) => t.clase === 'numero');
    assert.ok(new Set(seen.map((t) => t.texto)).size > 5, `${value} counts up: ${seen.length} values`);
    for (const { texto, caja: { x, y, ancho, alto } } of seen) {
      assert.ok(x >= 60 && x + ancho <= 900 && y >= 250 && y + alto <= 1480, `${value}, at ${texto}: ${[x, y, x + ancho, y + alto]}`);
    }
  }
  // This refusal comes from a known fault of the engine (its issue 2): there is room on the left.
  // When it is fixed, change 2000 to a value refused for a good reason, or to one that passes.
  const [line] = await errors(2000, { countUp: true });
  assert.match(line, /^scene s1, layer number: TEXTO_DESBORDA: .*taking "countUp" out of render-plan\.json may be enough\.$/);
  for (const value of [2000, 3000, 384400]) assert.deepEqual(await errors(value), [], `${value} fits without it`);
  // Not the cause here, so not the advice.
  const long = { ...scene, number: { value: 1, suffix: ` ${'A LONG UNIT '.repeat(20)}` } };
  const asked = ask([image, number, label, caption], { scenes: [long] });
  const error = await theirs(asked).then(() => assert.fail('the engine took it'), (e) => e);
  assert.doesNotMatch((error.errores ?? [error]).map((e) => describe(e, { scenes: [long] }, asked)).join(), /countUp/);
});

test('the credit is the note of the scene, over a picture', async () => {
  const credited = ask([image, text, note, caption]);
  assert.deepEqual(credited.request.escenas[0].parametros, { imagen: 'image-1', modo: 'entera', titulo: 'in the shade', fuente: 'Illustration' });
  await theirs(credited);
  assert.equal('fuente' in shown([image, text, caption]).parametros, false);
});

test('each scene is followed by its pause, also the last one', async () => {
  const scenes = [scene, { ...scene, id: 's2' }, { ...scene, id: 's3' }];
  const asked = ask([image, text, caption], { scenes, pauses: [undefined, 0, 1.5] });
  assert.deepEqual(asked.request.escenas.map((e) => e.voz[0].pausa), [14400, 0, 72000]);
  const [line] = await theirs(asked);
  const [a, b, c] = line.escenas.map((e) => e.muestras);
  assert.equal(a - b, 14400);
  // The last one is made longer up to a whole frame.
  assert.ok(c - b >= 72000 && c - b < 72000 + 2000, `${c - b} samples`);
  const schema = loadValidators()['render-plan'];
  for (const [pauseAfter, fine] of [[0, true], [60, true], [-0.1, false], [60.1, false]]) assert.equal(schema(plan([image, caption], { pauseAfter })), fine, `pauseAfter ${pauseAfter}`);
});

test('some words of a title are highlighted, over a picture and on a card', async () => {
  const lit = (highlight) => ({ ...text, highlight });
  const over = ask([image, lit('the  shade'), note, caption]);
  assert.deepEqual(over.request.escenas[0].parametros, { imagen: 'image-1', modo: 'entera', titulo: 'in the shade', destacado: 'the  shade', fuente: 'Illustration' });
  await theirs(over);
  const card = ask([lit('shade'), caption]);
  assert.deepEqual(card.request.escenas[0].parametros, { rotulo: '—', texto: 'in the shade', destacado: 'shade' });
  await theirs(card);
  await theirs(ask([image, lit('The Shade'), caption])); // capitals do not matter
  // What is refused here is what the engine refuses.
  for (const wrong of ['shad', 'the in', 'light', ' ', 'shade.']) {
    assert.throws(() => ask([image, lit(wrong), caption]), /scene s1, layer text: "highlight" must be words of the "onScreen" text/, wrong);
    const asked = ask([image, text, caption]);
    asked.request.escenas[0].parametros.destacado = wrong;
    await assert.rejects(theirs(asked), undefined, `engine: ${wrong}`);
  }
});

test('the captions take their words and lines from the scene, then from the video', async () => {
  const captions = (layer, general) => shown([image, text, layer], { look: { captions: general } }).subtitulos;
  assert.equal(captions(caption), undefined, 'the engine shares them out');
  assert.deepEqual(captions(caption, { words: 4, lines: 1 }), { palabras: 4, renglones: 1 });
  assert.deepEqual(captions({ ...caption, words: 2 }, { words: 4, lines: 1 }), { palabras: 2, renglones: 1 });
  assert.deepEqual(captions({ ...caption, lines: 2 }), { palabras: 3, renglones: 2 });
  const schema = loadValidators()['render-plan'];
  for (const [settings, fine] of [[{ words: 1 }, true], [{ words: 20 }, true], [{ words: 0 }, false], [{ words: 21 }, false], [{ lines: 1 }, true], [{ lines: 4 }, true], [{ lines: 0 }, false], [{ lines: 5 }, false]]) {
    const named = JSON.stringify(settings);
    assert.equal(schema(plan([image, { ...caption, ...settings }])), fine, `scene: ${named}`);
    assert.equal(schema({ ...plan([image, caption]), captions: settings }), fine, `video: ${named}`);
    const asked = ask([image, { ...caption, ...settings }]);
    if (fine) await theirs(asked);
    else await assert.rejects(theirs(asked), undefined, `engine: ${named}`);
  }
  const wordy = { ...scene, onScreen: undefined, narration: 'Rain is good for all the trees.' };
  const texts = async (layer) => (await theirs(ask([image, layer], { scenes: [wordy] })))[0].escenas[0].subtitulos.map((c) => c.texto);
  const longest = (all) => Math.max(...all.map((t) => t.split(' ').length));
  // Where it cuts is the engine's. Ours is that three is a limit only when the plan says so.
  assert.equal(longest(await texts({ ...caption, words: 3 })), 3);
  assert.equal(longest(await texts(caption)), 4);
  const [line] = await theirs(ask([image, { ...caption, words: 2, lines: 1 }]));
  assert.ok(line.escenas[0].subtitulos.every((c) => c.texto.split(' ').length <= 2));
});

test('what the plan says for the whole video is translated, and left out when it is not there', () => {
  const layers = [image, number, label, caption];
  assert.equal('estilo' in ask(layers).request, false);
  const scenes = [{ ...scene, number: { value: 640, says: 'six hundred' } }];
  const { request } = ask(layers, { scenes, look: { captions: { position: 62, words: 4 }, title: { seconds: 1.5 }, countUp: true } });
  assert.deepEqual(request.estilo, { lugar: 62, titulo: { dura: 1.5 } });
  assert.deepEqual(request.escenas[0].subtitulos, { palabras: 4 });
  assert.deepEqual(request.escenas[0].parametros, { imagen: 'image-1', modo: 'entera', etiqueta: 'IT TAKES', valor: 640, dice: 'six hundred', contar: true });
  assert.deepEqual(ask(layers, { look: { captions: { position: 0 }, title: { seconds: 'scene' } } }).request.estilo, { lugar: 0, titulo: { dura: 'escena' } });
  const schema = loadValidators()['render-plan'];
  for (const [setting, fine] of [
    [{ captions: { position: 0 } }, true], [{ captions: { position: 100 } }, true], [{ captions: { position: -1 } }, false], [{ captions: { position: 101 } }, false],
    [{ title: { seconds: 0.5 } }, true], [{ title: { seconds: 'scene' } }, true], [{ title: { seconds: 60 } }, true], [{ title: { seconds: 0.4 } }, false], [{ title: { seconds: 60.1 } }, false], [{ title: { seconds: 'video' } }, false],
    [{ countUp: false }, true], [{ countUp: 'yes' }, false],
  ]) assert.equal(schema({ ...plan(layers), ...setting }), fine, JSON.stringify(setting));
});

test('what cannot be is refused, with the scene, the layer and the way out', () => {
  const bare = { ...scene, number: undefined, label: undefined };
  for (const [layers, message, one = scene] of [
    [[image, number, label, caption], 'scene s1, layer number: the scene has no "number" in script.json', { ...bare, label: 'L' }],
    [[image, number, caption], 'scene s1, layer number: it needs a "label" layer'],
    [[number, label, caption], 'scene s1, layer number: it needs an "image" or a "clip" behind it'],
    [[image, note, caption], 'scene s1, layer note: the scene has no "note" in script.json', { ...bare, note: undefined }],
    [[text, note, caption], 'scene s1, layer note: shorts-engine has no place for it on a card'],
    [[image, number, number, label, caption], 'scene s1, layer number: shorts-engine draws only one per scene'],
    [[image, { ...number, size: 90 }, label, caption], 'scene s1, layer number: shorts-engine has no "size" setting'],
    [[image, { ...note, delay: 1 }, caption], 'scene s1, layer note: shorts-engine has no "delay" setting'],
    [[image, number, label, { ...text, highlight: 'shade' }, caption], 'scene s1, layer text: "highlight" is for a title'],
    [[image, label, caption], 'scene s1, layer label: shorts-engine has no place for it over a picture'],
  ]) {
    assert.throws(() => ask(layers, { scenes: [one] }), (error) => error.message.includes(message) && error.message.includes('--engine built-in'), message);
  }
  assert.throws(() => ask([image, number, caption], { pauses: [2] }), /\(it does not have "pauseAfter" and "number": take them out of render-plan\.json first\)/);
});

test('an engine error names the layer of a number and of a credit', async () => {
  const say = async (layers, one) => {
    const asked = ask(layers, { scenes: [one] });
    const error = await theirs(asked).then(() => assert.fail('the engine took it'), (e) => e);
    return (error.errores ?? [error]).map((e) => describe(e, { scenes: [one] }, asked)).join('\n');
  };
  const long = 'A TEXT THAT GOES ON AND ON '.repeat(8).trim();
  assert.match(await say([image, number, label, caption], { ...scene, number: { value: 1, suffix: ` ${long}` } }), /scene s1, layer number: TEXTO_DESBORDA/);
  assert.match(await say([image, text, note, caption], { ...scene, note: long }), /scene s1, layer note: BLOQUE_NO_ENTRA/);
  assert.match(await say([image, { ...number, at: '@never' }, label, caption], scene), /scene s1, layer number: ANCLA_NO_ENCONTRADA/);
});

test('the texts of the engine about titles, captions and numbers name the fields of ShortForge', () => {
  const say = (codigo, ingles, more) => describe({ codigo, ingles, ...more }, { scenes: [scene] });
  const at = { escena: 's1' };
  for (const [codigo, more, ingles, ours] of [
    ['LUGAR_FUERA', { campo: 'estilo.lugar' }, 'Captions do not fit in the safe area at 95% of the height. Set estilo.lugar from 20 to 70.',
      'LUGAR_FUERA: Captions do not fit in the safe area at 95% of the height. Set "captions.position" from 20 to 70.'],
    ['DICE_NO_ENCONTRADO', { ...at, campo: 'parametros.dice' }, '“move en earlier” is not said while the number is on screen. Copy the words exactly as they appear in frase, or move en earlier.',
      'scene s1, layer number: DICE_NO_ENCONTRADO: “move en earlier” is not said while the number is on screen. Copy the words into "says" exactly as they appear in "narration", or move "at" earlier.'],
    ['VOZ_SIN_SUBTITULO', at, 'The voice says “titulo” while the title is on screen, and the title does not have it word for word, so both the title and those captions are shown. Write those words in titulo, or shorten estilo.titulo.dura.',
      'scene s1, layer text: VOZ_SIN_SUBTITULO: The voice says “titulo” while the title is on screen, and the title does not have it word for word, so both the title and those captions are shown. To show only the title, write those words in "onScreen", or shorten "title.seconds".'],
    ['DICE_REPETIDO', { ...at, campo: 'parametros.dice' }, '“into dice” is said more than once while the number 640 is on screen, so its caption stays. Copy more of the words that say it into dice, such as its unit.',
      'scene s1, layer number: DICE_REPETIDO: “into dice” is said more than once while the number 640 is on screen, so its caption stays. Copy more of the words that say it into "says", such as its unit.'],
    ['TITULO_CON_SUBTITULOS', at, 'The title and the captions are on screen at the same time. Check that both can be read, or remove estilo.titulo to let the title leave before the first caption.',
      'scene s1, layer text: TITULO_CON_SUBTITULOS: The title and the captions are on screen at the same time. Check that both can be read, or remove "title" from render-plan.json to let the title leave before the first caption.'],
    ['NUMERO_SIN_RECONOCER', at, 'Could not tell which spoken words say the number 640, so its caption stays: “dice”. Copy those words into dice, for example “six hundred forty degrees”.',
      'scene s1, layer number: NUMERO_SIN_RECONOCER: Could not tell which spoken words say the number 640, so its caption stays: “dice”. Copy those words into "says", for example “six hundred forty degrees”.'],
    ['CUENTA_SIN_LUGAR', { ...at, campo: 'parametros.en' }, 'The voice says 640 too soon after it appears, so it does not count up. Move en earlier or remove contar.',
      'scene s1, layer number: CUENTA_SIN_LUGAR: The voice says 640 too soon after it appears, so it does not count up. Move "at" earlier or remove "countUp".'],
    ['REGION_TAPADA', { ...at, id: 'subtitulo-2' }, 'The captions cover the proteger region. They stay at one height in the whole video: change estilo.lugar, use a smaller region or another image for this format.',
      'scene s1, layer caption: REGION_TAPADA: The captions cover the "protect" region. They stay at one height in the whole video: change "captions.position", use a smaller region or another image for this format.'],
    ['SOLAPE', { ...at, id: 'titulo' }, 'It overlaps a caption. The captions stay at one height in the whole video and there is no room left for this text. Shorten it, change estilo.lugar or make the captions shorter.',
      'scene s1, layer text: SOLAPE: It overlaps a caption. The captions stay at one height in the whole video and there is no room left for this text. Shorten it, change "captions.position" or make the captions shorter.'],
  ]) assert.equal(say(codigo, ingles, more), ours);
});

test('the engine itself gives those texts, and its advice names no field of its own', async () => {
  const titled = { ...scene, label: undefined, number: undefined };
  const covered = { x: 0.3, y: 0.55, width: 0.3, height: 0.1 };
  for (const [code, ours, layers, one, look] of [
    ['LUGAR_FUERA', 'Set "captions.position" from', [image, text, caption], titled, { captions: { position: 99 } }],
    ['TITULO_CON_SUBTITULOS', 'remove "title" from render-plan.json', [image, text, caption], titled, { title: { seconds: 'scene' } }],
    ['VOZ_SIN_SUBTITULO', 'or shorten "title.seconds"', [image, text, caption], titled],
    ['DICE_NO_ENCONTRADO', 'Copy the words into "says"', [image, number, label, caption], { ...scene, number: { value: 640, says: 'forty' } }],
    ['DICE_REPETIDO', 'say it into "says", such', [image, number, label, caption], { ...scene, narration: 'Six hundred days and six hundred nights.', number: { value: 600, says: 'six hundred' } }],
    ['NUMERO_SIN_RECONOCER', 'Copy those words into "says"', [image, number, label, caption], scene],
    ['CUENTA_SIN_LUGAR', 'Move "at" earlier or remove "countUp"', [image, { ...number, at: '@six' }, label, caption], { ...scene, number: { value: 600 } }, { countUp: true }],
    ['REGION_TAPADA', 'change "captions.position"', [{ ...image, protect: covered }, text, caption], { ...titled, onScreen: 'It takes six' }],
  ]) {
    const asked = ask(layers, { scenes: [one], look });
    const said = [];
    await theirs(asked, (warning) => said.push(warning)).catch((error) => said.push(...(error.errores ?? [error])));
    const lines = said.map((e) => describe(e, { scenes: [one] }, asked));
    assert.ok(lines.some((line) => line.includes(`${code}: `) && line.includes(ours)), `${code}: ${lines.join(' | ')}`);
    // Before the dash the engine says where it is, with its own names.
    assert.doesNotMatch(lines.map((line) => line.split(' — ').at(-1)).join('\n'), /estilo|titulo|\bdice\b|contar|\ben\b|frase|lugar|proteger/);
  }
});

test('the caption of a number is left out only when the voice says it with its unit', async () => {
  const captions = async (narration, number) => {
    const one = { ...scene, narration, number: { value: 640, suffix: ' °C', ...number } };
    const said = [];
    const [line] = await theirs(ask([image, { type: 'number' }, label, caption], { scenes: [one] }), (warning) => said.push(warning.codigo));
    return [line.escenas[0].subtitulos.map((c) => c.texto).join(' '), said];
  };
  assert.deepEqual(await captions('It takes six hundred forty degrees here.'), ['It takes here.', []]);
  assert.deepEqual(await captions('It takes six hundred forty here.'), ['It takes six hundred forty here.', ['NUMERO_SIN_RECONOCER']]);
  assert.deepEqual(await captions('It takes six hundred forty here.', { says: 'six hundred forty' }), ['It takes here.', []]);
});

test('the times a voice gives for its words reach the engine, and a wrong list is refused', async () => {
  const calls = [];
  const engine = { renderizar: async (request, options) => { calls.push(options.palabras); throw new Error('stop'); } };
  const scenes = [scene, { ...scene, id: 's2' }];
  const send = (words) => renderShorts(engine, ask([text, caption], { scenes }), { id: 'leaf', script: { scenes }, projectDir: root, workDir: 'w', takes: ['1.wav', '2.wav'], words });
  // Only the scenes that have them: the engine works out the others.
  await assert.rejects(send([undefined, [{ word: 'It', start: 0, end: 0.25 }, { word: 'takes', start: 0.25, end: 0.5 }]]), /stop/);
  await assert.rejects(send([]), /stop/);
  assert.deepEqual(calls, [{ 'scene-2': [{ palabra: 'It', inicio: 0, fin: 12000 }, { palabra: 'takes', inicio: 12000, fin: 24000 }] }, undefined]);
  for (const wrong of [[], 'It takes', [{ word: 'It', start: 0 }], [{ word: 'It', start: 0.2, end: 0.1 }], [{ word: 'It', start: '0', end: 1 }], [{ palabra: 'It', start: 0, end: 1 }]]) {
    await assert.rejects(send([wrong]), /scene s1: the "words" your voice module gives must be a list of \{ word, start, end \}, in seconds/, JSON.stringify(wrong));
  }
  assert.equal(calls.length, 2);
  const said = describe({ codigo: 'FRASE_EQUIVOCADA', toma: 'scene-2', ingles: 'Expected a but found b. Match frase to the words in palabras.' }, { scenes });
  assert.equal(said, 'scene s2: FRASE_EQUIVOCADA: Expected a but found b. Make the words your voice module gives those of the narration.');
});

test('another number makes the video out of date, and a number needs a fact', () => {
  const script = { language: 'en', scenes: [scene] };
  const change = (value) => sourceHash(plan([text]), { ...script, scenes: [{ ...scene, number: value }] }, root);
  const hashes = [undefined, { value: 640 }, { value: 931 }, { value: 640, suffix: '%' }, { value: 640, prefix: '%' }, { value: 640, decimals: 1 }, { value: 640, says: 'n' }].map(change);
  assert.equal(new Set(hashes).size, hashes.length);
  assert.equal(change({ value: 640, suffix: '%' }), change({ suffix: '%', value: 640 }), 'the order of the fields does not matter');

  const dir = demo((s) => ({ ...s, scenes: s.scenes.map((one, i) => (i === 3 ? { ...one, number: { value: 7 } } : one)) }));
  assert.match(checkWork(dir, { id: 'glass-rain' }).errors.join('\n'), /scene s4 states a number without citing a fact/);
});

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
function demo(changeScript = (s) => s, changePlan = (p) => p) {
  const dir = mkdtempSync(join(root, 'demo-'));
  cpSync(example, dir, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  for (const [name, change] of [['script', changeScript], ['render-plan', changePlan]]) {
    const file = join(dir, 'work', 'glass-rain', `${name}.json`);
    writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf8')))));
  }
  return dir;
}

test('the built-in engine refuses the number and the pause it would leave out', async () => {
  const first = (change) => (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i ? s : { ...s, ...change(s) })) });
  await assert.rejects(renderItem(demo(undefined, first(() => ({ pauseAfter: 1 }))), 'glass-rain'), /scene s1: the built-in engine has no "pauseAfter" setting: render with --engine shorts-engine, or take "pauseAfter" out/);
  await assert.rejects(renderItem(demo(undefined, first((s) => ({ layers: [...s.layers, number] }))), 'glass-rain'), /scene s1, layer number: the built-in engine does not draw this layer/);
  for (const [name, value] of [['captions', { words: 2 }], ['title', { seconds: 1 }], ['countUp', true]]) {
    await assert.rejects(renderItem(demo(undefined, (p) => ({ ...p, [name]: value })), 'glass-rain'), (e) => e.message.includes(`render-plan.json has "${name}", and the built-in engine has no such setting: render with --engine shorts-engine, or take "${name}" out`), name);
  }
  for (const [type, setting] of [['text', { highlight: 'rain' }], ['caption', { words: 2 }], ['caption', { lines: 1 }]]) {
    const [name] = Object.keys(setting);
    await assert.rejects(renderItem(demo(undefined, first(() => ({ layers: [{ type, ...setting }] }))), 'glass-rain'), (e) => e.message.includes(`scene s1, layer ${type}: the built-in engine has no "${name}" setting`), name);
  }
});

test('a number over a picture, with the words and the pause of the project', async () => {
  const project = mkdtempSync(join(root, 'real-'));
  const item = join(project, 'work', 'leaf');
  mkdirSync(join(item, 'assets'), { recursive: true });
  mkdirSync(join(project, 'tts'));
  for (const end of ['', '.license.json']) cpSync(`${photo}${end}`, join(item, 'assets', `leaf.png${end}`));
  // A tone per word, and when each one sounds.
  writeFileSync(join(project, 'tts', 'tones.mjs'), `
    export async function synthesize({ text }) {
      const rate = 48000, samples = [], words = [];
      for (const [i, word] of text.split(' ').entries()) {
        const start = samples.length / rate;
        for (let k = 0; k < rate * 0.4; k += 1) samples.push(0.25 * Math.min(1, k / 480, (rate * 0.4 - k) / 480) * Math.sin(2 * Math.PI * (k / rate) * (300 + 170 * i + 500 * (k / rate))));
        words.push({ word, start, end: samples.length / rate });
        for (let k = 0; k < rate * 0.05; k += 1) samples.push(0);
      }
      return { samples: Float32Array.from(samples), sampleRate: rate, words };
    }`);
  const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
  save('state.json', { id: 'leaf', step: 'scripted', owner: null, blocked: null, updatedAt: '2026-01-15T12:00:00Z', evidence: { step: 'scripted', kind: 'check', ref: 'none' } });
  save('research.json', { id: 'leaf', facts: [{ id: 'f1', claim: 'c', status: 'unverified' }] });
  save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ ...scene, number: { ...scene.number, says: 'six hundred days' }, facts: ['f1'], hedged: true }] });
  const layers = [{ type: 'image', asset: 'work/leaf/assets/leaf.png' }, { ...number, at: '@six' }, label, text, note, { ...caption, lines: 1 }];
  const captions = { words: 2 };
  save('render-plan.json', { ...plan(layers, { pauseAfter: 1 }), captions, engine: 'shorts-engine', voice: { provider: 'silent' } });

  await renderItem(project, 'leaf', { tts: 'tones' });
  const kept = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
  assert.deepEqual(kept.captions, captions);
  const [made] = kept.scenes;
  assert.deepEqual([made.layers, made.pauseAfter], [layers, 1]);
  // Five words, the last one ending at 2.2 seconds, and the pause.
  assert.ok(Math.abs(made.seconds - 3.2) < 0.05, `${made.seconds} s`);
  // Length is up to the platform, and this one is as short as it can be.
  assert.deepEqual(checkWork(project, { id: 'leaf' }).errors.filter((e) => !/duration/.test(e)), []);
});
