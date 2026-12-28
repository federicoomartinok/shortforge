// How each frame is put together: one small video that is right, and one for each
// fault, which fails for that and for nothing else. Every text is measured in the
// finished file, so a record that says otherwise fails too.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { approve } from '../cli/lib/approve.mjs';
import { axisOf, NOT_MEASURED, readComposition, verdict, writeComposition } from '../cli/lib/composition.mjs';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { passBlindQa } from './fixtures/blind-qa.mjs';
import { describe } from '../cli/lib/shorts-engine.mjs';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

const temps = [];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });
const temp = (name) => temps[temps.push(mkdtempSync(join(tmpdir(), `sf-composition-${name}-`))) - 1];
const valid = loadValidators().composition;

const FRAME = { width: 1080, height: 1920, fps: 30, frames: 60 };
const COLORS = { text: '#FFFFFF', highlight: '#4CC9FF', outline: '#0E0F13' };
const FULL = { source: 'photo.png', type: 'image', fit: 'fill', start: 0, end: 60, band: false, box: { x: 0, y: 0, width: 1080, height: 1920 } };
const BAND = { ...FULL, fit: 'whole', band: true, box: { x: 0, y: 500, width: 1080, height: 900 } };

/** A text with an outline, drawn with its middle at x and its top at y, and the box of what was drawn. */
function drawn(id, kind, text, { x = 540, y, size = 90, start = 0, end = 60, still = start, block = kind, ...more }) {
  const canvas = createCanvas(FRAME.width, FRAME.height);
  const ctx = canvas.getContext('2d');
  const outline = Math.round(size * 0.075);
  ctx.font = `bold ${size}px Inter`;
  ctx.lineJoin = 'round';
  const put = (left, base) => {
    ctx.clearRect(0, 0, FRAME.width, FRAME.height);
    ctx.lineWidth = 2 * outline;
    ctx.strokeStyle = COLORS.outline;
    ctx.fillStyle = COLORS.text;
    ctx.strokeText(text, left, base);
    ctx.fillText(text, left, base);
    const { data } = ctx.getImageData(0, 0, FRAME.width, FRAME.height);
    const box = { left: Infinity, top: Infinity, right: 0, bottom: 0 };
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 128) continue;
      const [px, py] = [((i - 3) / 4) % FRAME.width, Math.floor((i - 3) / 4 / FRAME.width)];
      box.left = Math.min(box.left, px);
      box.right = Math.max(box.right, px + 1);
      box.top = Math.min(box.top, py);
      box.bottom = Math.max(box.bottom, py + 1);
    }
    return box;
  };
  const first = put(200, 900);
  const box = put(200 + Math.round(x - (first.left + first.right) / 2), 900 + y - first.top);
  while ((box.left + box.right) / 2 < x) box.right += 1; // rounded outwards, as the engine does
  while ((box.left + box.right) / 2 > x) box.left -= 1;
  return {
    png: canvas.toBuffer('image/png'),
    text: { id, kind, block, text, start, end, still, size, lines: 1, outline, box: { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top }, ...more },
  };
}

/** A photo with light and dark parts and some detail, so a letter is not the only light thing. */
function photo(file, light, spots, shapes) {
  const canvas = createCanvas(FRAME.width, FRAME.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = light ? '#f4f4f2' : '#31506b';
  ctx.fillRect(0, 0, FRAME.width, FRAME.height);
  for (let i = 0; i < 400; i += 1) {
    ctx.fillStyle = light ? ['#ffffff', '#c9c9c4', '#8f9aa0'][i % 3] : ['#5f86a8', '#1d2f3f', '#e8edf0'][i % 3];
    ctx.fillRect((i * 389) % 1080, (i * 701) % 1920, 20 + ((i * 37) % 90), 6 + ((i * 53) % 60));
  }
  // Nothing but light shapes over something dark, which letters fall on and cut.
  if (shapes) {
    ctx.fillStyle = '#10131a';
    ctx.fillRect(0, 0, FRAME.width, FRAME.height);
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < shapes; i += 1) {
      ctx.beginPath();
      ctx.ellipse((i * 389) % 1080, (i * 701) % 1920, 8 + ((i * 37) % 32), 8 + ((i * 53) % 32), 0, 0, 7);
      ctx.fill();
    }
  }
  // White with a black edge, as a letter is.
  for (const [x, y, width, height] of spots) {
    ctx.fillStyle = COLORS.outline;
    ctx.fillRect(x - 9, y - 9, width + 18, height + 18);
    ctx.fillStyle = COLORS.text;
    ctx.fillRect(x, y, width, height);
  }
  writeFileSync(file, canvas.toBuffer('image/png'));
}

/** A video with these texts, and what the engine would say of it. */
function film(texts, { pictures = [FULL], light = false, safeArea = { left: 60, top: 250, right: 900, bottom: 1480 }, spots = [], shapes = 0, warnings = [], id = 's1' } = {}) {
  const out = temp('film');
  photo(join(out, 'photo.png'), light, spots, shapes);
  texts.forEach(({ png }, i) => writeFileSync(join(out, `${i}.png`), png));
  const chain = texts.map(({ text }, i) => `[${i ? `v${i}` : '0:v'}][${i + 1}:v]overlay=0:0:format=rgb:enable='between(n,${text.start},${text.end - 1})'[v${i + 1}]`);
  ffmpeg(['-y', '-loop', '1', '-framerate', '30', '-i', join(out, 'photo.png'), ...texts.flatMap((_, i) => ['-i', join(out, `${i}.png`)]),
    '-filter_complex', `${chain.join(';')};[v${texts.length}]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`, '-map', '[v]',
    '-frames:v', String(FRAME.frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-colorspace', 'bt709', join(out, 'video.mp4')]);
  return {
    out,
    composition: {
      frame: FRAME, safeArea, colors: COLORS, warnings,
      scenes: [{ id, start: 0, end: 60, texts: texts.map((t) => t.text), pictures }],
    },
  };
}

/** What render and check would say of a video, once measured. */
async function judged({ out, composition }) {
  await writeComposition(out, { id: 'leaf', engine: 'shorts-engine', engineVersion: '9.9.9', composition });
  const { composition: read, reason } = readComposition(out, valid);
  assert.equal(reason, undefined);
  return { ...verdict(read), read };
}
const says = async (made, errors, notes = []) => {
  const { read, ...said } = await judged(made);
  assert.deepEqual(said, { errors, notes }, JSON.stringify(read.measured));
  return read;
};

const title = (more) => drawn('title', 'title', 'Seeds sleep', { y: 300, size: 110, end: 30, ...more });
const caption = (more) => drawn('caption-0', 'caption', 'until spring', { y: 1200, start: 30, ...more });

test('a frame that is well put together has nothing to say, over a dark photo and a light one', async () => {
  const read = await says(film([title(), caption()]), []);
  assert.deepEqual(read.measured.texts.map((t) => t.status), ['match', 'match']);
  assert.deepEqual(read.scenes[0].measures, { centers: { title: 540, 'caption-0': 540 }, gaps: [], edges: [], twoLargeTexts: { seconds: 0, which: [] }, pictureShare: [1] });
  await says(film([title(), caption()], { light: true }), []);
});

test('texts off the center fail in one line, with the first place they are seen', async () => {
  await says(film([title(), caption({ x: 480 })]), ['scene s1, 1.0 s: "until spring" is centered at x=480, the frame at 540 (limit 8)']);
  await says(film([title({ x: 480 }), caption({ x: 480 })]), ['2 texts in 1 scene are centered at x=480, the frame at 540 (limit 8). The first, scene s1, 0.0 s: "Seeds sleep" is centered at x=480, the frame at 540 (limit 8)']);
  await says(film([title(), caption({ x: 533 })]), []);
});

test('while a number counts up only its last value goes on the middle', async () => {
  // The values before keep the right side of the last one.
  const count = (x, { gap = 0 } = {}) => {
    const last = drawn('number', 'number', '930', { x, y: 500, size: 200, block: 'main', start: 15, end: 30 });
    const edge = last.text.box.x + last.text.box.width;
    const at = (id, value, start, end) => {
      const { width } = drawn(id, 'number', value, { y: 500, size: 200 }).text.box;
      return drawn(id, 'number', value, { x: Math.round(edge - width / 2), y: 500, size: 200, block: 'main', start, end });
    };
    return film([at('number-0', '7', 0, 7), at('number-1', '185', 7, 15), last, caption(), ...(gap ? [drawn('label', 'label', 'DAYS', { y: 500 - gap - 49, size: 56, block: 'main', end: 7 })] : [])]);
  };
  const right = count(540);
  const [first] = right.composition.scenes[0].texts;
  assert.ok(first.box.x + first.box.width / 2 > 600, 'it is off the middle');
  await says(right, []);
  await says(count(500), ['scene s1, 0.5 s: "930" is centered at x=500, the frame at 540 (limit 8)']);
  // The rest is still asked of the values before.
  const close = await judged(count(540, { gap: 10 }));
  assert.equal(close.errors.length, 1, close.errors.join('\n'));
  assert.match(close.errors[0], /"7" and "DAYS" are \d+ px apart \(limit 28\)/);
  const moved = count(540);
  moved.composition.scenes[0].texts[1].box.x += 20;
  const { errors } = await judged(moved);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /^scene s1, 0\.2 s: "185" is not where the engine says/);
});

test('texts go on the middle of the frame, or of a safe area far to one side', async () => {
  const at = (left, right) => axisOf(FRAME, { left, right });
  assert.deepEqual([at(60, 900), at(100, 980), at(0, 1080)], Array(3).fill({ x: 540, of: 'the frame' }));
  // With the left at 60, the middle of the frame leaves three quarters of the width up to 828.
  assert.deepEqual([at(60, 828), at(60, 827)], [{ x: 540, of: 'the frame' }, { x: 444, of: 'the safe area' }]);
  assert.deepEqual([at(252, 1020), at(253, 1020)], [{ x: 540, of: 'the frame' }, { x: 637, of: 'the safe area' }]);
  const safeArea = { left: 60, top: 250, right: 800, bottom: 1480 };
  await says(film([title({ x: 430, size: 90 }), caption({ x: 430 })], { safeArea }), []);
  await says(film([title({ x: 430, size: 90 }), caption()], { safeArea }), ['scene s1, 1.0 s: "until spring" is centered at x=541, the safe area at 430 (limit 8)']);
});

test('a text over the edge of a band fails, and one near it is noted', async () => {
  const at = (y) => film([title(), caption({ y })], { pictures: [BAND] }); // the band ends at 1400
  const over = await judged(at(1360));
  assert.equal(over.errors.length, 1, over.errors.join('\n'));
  assert.match(over.errors[0], /^scene s1, 1\.0 s: "until spring" goes \d+ px over the edge of the picture \(limit: all inside or all outside\)$/);
  await says(at(1420), ['scene s1, 1.0 s: "until spring" is 20 px from the edge of the picture (limit 30)']);
  await says(at(1445), [], ['scene s1, 1.0 s: "until spring" is 45 px from the edge of the picture (60 is better)']);
  await says(at(1460), []);
  // A picture that fills the frame has no edge to cross.
  await says(film([title(), caption({ y: 1360 })]), []);
});

test('texts too close to each other fail, and a block can be tighter', async () => {
  const pair = (gap, more) => {
    const label = drawn('label', 'label', 'TREES', { y: 300, size: 56, block: 'main' });
    return film([label, drawn('other', 'detail', 'in one forest', { y: label.text.box.y + label.text.box.height + gap, size: 60, block: 'main', ...more })]);
  };
  await says(pair(20), ['scene s1, 0.0 s: "TREES" and "in one forest" are 20 px apart (limit 28)']);
  await says(pair(29), []);
  await says(pair(29, { block: 'credit' }), ['scene s1, 0.0 s: "TREES" and "in one forest" are 29 px apart (limit 30)']);
  await says(pair(45, { block: 'credit' }), [], ['scene s1, 0.0 s: "TREES" and "in one forest" are 45 px apart (60 is better)']);
});

test('two large texts at once fail after half a second, with the cause and what to change', async () => {
  const both = 'scene s1, 0.5 s: the title and the captions are on screen together for 0.53 s (limit 0.5). In this case the voice says other words than the title: write in "onScreen" the words it says, or leave the title out of the scene';
  await says(film([title(), caption({ start: 15 })]), []);
  await says(film([title({ end: 31 }), caption({ start: 15 })]), [both]);

  const number = (more) => [drawn('number', 'number', '930', { y: 500, size: 200, block: 'main', ...more }), drawn('label', 'label', 'DEGREES', { y: 300, size: 56, block: 'main', ...more })];
  await says(film([...number({ end: 30 }), caption()]), []);
  const line = (cause) => `scene s1, 0.0 s: the number and the captions are on screen together for 2 s (limit 0.5). In this case ${cause}`;
  const stays = line('the number stays to the end of the scene, as the voice does not say it or goes on with it there: write in "says" of the number the words that say it, and set its "at" to them or take "at" out');
  await says(film([...number(), caption({ start: 0 })]), [stays]);
  const early = 'the number comes in before the voice says it';
  const before = (cause) => `scene s1, 0.0 s: the number and the captions are on screen together for 1 s (limit 0.5). In this case ${cause}`;
  await says(film([...number({ end: 45 }), caption({ start: 0, end: 30 })]), [before(`${early}: set its "at" to the word of the number, or take "at" out`)]);
  // Counting up, it goes through other values first.
  await says(film([drawn('number-0', 'number', '185', { y: 500, size: 200, block: 'main', end: 15 }), ...number({ start: 15, end: 45 }), caption({ start: 0, end: 30 })]), [before(`${early}, to count up: take "countUp" out`)]);
  const goesOn = line('the voice goes on before the number can be read: give the number its own sentence in "narration", or say something longer with it');
  await says(film([...number(), caption({ start: 0 })], { warnings: [{ code: 'NUMERO_CON_SUBTITULOS', scene: 's1', message: 'x' }] }), [goesOn]);
  for (const code of ['NUMERO_SIN_RECONOCER', 'DICE_REPETIDO']) {
    const unknown = line('the engine does not know which words say the number, so it stays to the end: write those words in "says" of the number, as the narration has them');
    await says(film([...number(), caption({ start: 0 })], { warnings: [{ code, scene: 's1', message: 'x' }] }), [unknown]);
  }
});

test('different pairs of large texts in a scene count together, and each is named', async () => {
  // The title and a caption for 10 frames, and later the number and a caption for 9.
  const texts = (last) => [
    title({ end: 10 }), caption({ start: 0, end: 10 }),
    drawn('number', 'number', '930', { y: 500, size: 200, start: 30, end: 40 }), drawn('caption-1', 'caption', 'of them', { y: 1200, start: 40 - last, end: 60 }),
  ];
  await says(film(texts(9)), ['scene s1, 0.0 s: two large texts are on screen together for 0.63 s in all, the title and the captions for 0.33 s and the number and the captions for 0.3 s (limit 0.5). In this case the voice says other words than the title: write in "onScreen" the words it says, or leave the title out of the scene; and the number comes in before the voice says it: set its "at" to the word of the number, or take "at" out']);
  await says(film(texts(5)), []);
});

test('a small band and a slow clip are noted, and do not fail', async () => {
  const small = { ...BAND, box: { x: 0, y: 600, width: 1080, height: 480 } };
  await says(film([title(), caption({ y: 1200 })], { pictures: [small] }), [], ['scene s1, 0.0 s: photo.png is in a band that takes 25% of the frame (45% is better): "fit": "fill" shows it full screen']);
  await says(film([title(), caption()], { pictures: [{ ...FULL, source: 'climb.mp4', type: 'clip', speed: 0.2 }] }), [], ['scene s1, 0.0 s: climb.mp4 goes at 0.2 of its speed, and under 0.5 it looks jerky']);
});

test('a text that is not where the engine says fails, with both boxes', async () => {
  const made = film([title(), caption()]);
  const text = made.composition.scenes[0].texts[1];
  text.box = { ...text.box, y: text.box.y - 20 };
  const moved = await judged(made);
  assert.equal(moved.errors.length, 1, moved.errors.join('\n'));
  assert.match(moved.errors[0], /^scene s1, 1\.0 s: "until spring" is not where the engine says in the video: declared x=\d+ y=1180 \d+x\d+, measured x=\d+ y=1199 \d+x\d+$/);
  // Off the middle in the video only: the record alone would pass.
  const aside = film([title(), caption({ x: 520 })]);
  aside.composition.scenes[0].texts[1].box.x += 20;
  assert.match((await judged(aside)).errors.join('\n'), /"until spring" is not where the engine says/);
});

test('a text that is not in the video fails, and one that is never still says it was not measured', async () => {
  const made = film([title(), caption()]);
  made.composition.scenes[0].texts.push({ ...made.composition.scenes[0].texts[1], id: 'credit', kind: 'credit', block: 'credit', text: 'NASA', box: { x: 440, y: 1500, width: 200, height: 40 } });
  const lost = await judged(made);
  assert.equal(lost.errors.length, 1, lost.errors.join('\n'));
  assert.match(lost.errors[0], /^scene s1, 1\.0 s: "NASA" is not seen in the video: declared x=440 y=1500 200x40/);
  await says(film([title({ still: 30 }), caption()]), [], ['scene s1, 0.0 s: "Seeds sleep" could not be measured in the video: it is never still']);
});

test('something in the picture that looks like a letter is not taken for one', async () => {
  // Next to the text and under one of its letters, with frames without the text to compare.
  const { x, y, height } = caption().text.box;
  const spots = [[x - 34, y + 20, 16, 50], [x + 4, y - 20, 90, height + 40]];
  await says(film([title(), caption()], { spots }), []);
  // With no such frame nothing tells them apart, and it says so.
  const whole = film([title({ end: 14 }), caption({ start: 0 })], { spots: [spots[0]] });
  await says(whole, [], ['scene s1, 0.0 s: "until spring" could not be measured in the video: the picture has something like a letter next to it, and the text is there for the whole scene']);
});

// Light shapes all over: the title falls on some and cuts others, and comes and goes in the scene.
const CROWDED = { shapes: 250 };
const LIKE_LETTERS = 'the picture has light shapes like letters behind it or next to it';

test('over a picture full of light shapes a right text is not measured, and one elsewhere or missing still fails', async () => {
  const texts = () => [title(), caption({ y: 1000, end: 50 })];
  await says(film(texts(), CROWDED), [], [`scene s1, 0.0 s: "Seeds sleep" could not be measured in the video: ${LIKE_LETTERS}`]);
  const status = async (change, options) => {
    const made = film(texts(), options);
    change(made.composition.scenes[0].texts);
    return (await judged(made)).read.measured.texts.map((t) => t.status);
  };
  for (const [x, y] of [[25, 0], [-25, 0], [0, 25], [0, -25]]) {
    const move = (all) => { for (const t of all) t.box = { ...t.box, x: t.box.x + x, y: t.box.y + y }; };
    assert.deepEqual(await status(move, CROWDED), ['off', 'off'], `${x}, ${y}`);
  }
  // Where there is no text, the shapes are not taken for one.
  const away = (all) => { for (const t of all) t.box = { ...t.box, y: t.box.y + 250 }; };
  assert.deepEqual(await status(away, CROWDED), ['not-found', 'not-found']);

  // A text with a piece missing is not completed by a shape that was there before.
  const lacking = film([title({ y: 350, start: 10, end: 50 }), caption({ y: 1000, end: 50 })], CROWDED);
  const [first] = lacking.composition.scenes[0].texts;
  first.box = { ...first.box, x: first.box.x - 40, width: first.box.width + 40 };
  assert.equal((await judged(lacking)).read.measured.texts[0].status, 'off');

  // Nor is one that is whole, with its last letter over something light and a shape where it should start.
  const tall = drawn('caption-0', 'caption', 'a tall hill', { y: 1000, start: 30, end: 50 });
  const { x: left, y: top, width, height } = tall.text.box;
  const by = 24; // the last letter and its space
  const spots = [[left - by + 7, top + 30, by + 4, 40], [left + width - 34, top - 14, 48, height + 28]];
  const moved = film([title(), tall], { spots });
  moved.composition.scenes[0].texts[1].box.x -= by;
  assert.equal((await judged(moved)).read.measured.texts[1].status, 'off');
});

test('a video in which no text could be measured fails, with the reason and what to change', async () => {
  const none = (first, reason, change) => [`the composition was not measured: no text could be found in the video for sure, so nothing backs what shorts-engine says. The first, scene s1, 0.0 s: "${first}": ${reason}. ${change}, and render again`];
  await says(film([title(), caption({ end: 50 })], CROWDED), none('Seeds sleep', LIKE_LETTERS, 'Use another picture behind the texts, or a "crop" of it with fewer light shapes'));
  await says(film([title({ still: 30 }), caption({ still: 60 })]), none('Seeds sleep', 'it is never still', 'Leave the texts on screen for longer, with more words in "narration"'));
});

PROVIDERS.tone = { synthesize: () => ({ samples: new Float32Array(2400), sampleRate: 24000 }) };
const KIND = { title: 'titulo', number: 'numero', label: 'etiqueta', caption: 'subtitulo', credit: 'credito' };

/** An engine that hands over a video and reports it as the real one does, or not at all. */
const engine = ({ out, composition }, { silent = false, report = (whole) => whole } = {}) => ({
  chequear: async () => [],
  async renderizar({ escenas }, { trabajo, alAvanzar }) {
    for (const etapa of ['chequeo', 'salida', 'CODIFICADOR', 'firmas']) await alAvanzar({ etapa });
    mkdirSync(trabajo, { recursive: true });
    cpSync(join(out, 'video.mp4'), join(trabajo, 'salida.mp4'));
    writeFileSync(join(trabajo, 'linea.json'), JSON.stringify({ escenas: escenas.map((_, i) => ({ inicio: i, fin: i + 1, subtitulos: [] })) }));
    const box = ({ x, y, width, height }) => ({ x, y, ancho: width, alto: height });
    const composicion = {
      version: 1, cuadro: { ancho: 1080, alto: 1920, fps: 30, cuadros: 60 }, zona: { x0: 60, y0: 250, x1: 900, y1: 1480 }, etapas: [{ nombre: 'chequeo', ms: 5 }],
      colores: { texto: COLORS.text, resaltado: COLORS.highlight, contorno: COLORS.outline },
      avisos: composition.warnings.map((w) => ({ codigo: w.code, escena: w.scene, mensaje: 'algo', ingles: w.message })),
      escenas: composition.scenes.map((s) => ({
        id: s.id, desde: s.start, hasta: s.end,
        textos: s.texts.map((t) => ({ id: t.id, clase: KIND[t.kind], bloque: ['title', 'number', 'label'].includes(t.kind) ? 'principal' : KIND[t.kind], texto: t.text, desde: t.start, hasta: t.end, quieto: t.still, letra: t.size, renglones: t.lines, contorno: t.outline, caja: box(t.box) })),
        imagenes: s.pictures.map((p) => ({ fuente: 'clip-1', tipo: 'clip', modo: 'llena', desde: p.start, hasta: p.end, velocidad: 1, relleno: p.band, caja: box(p.box) })),
      })),
    };
    return { version: '9.9.9', salidas: [{ mp4: join(trabajo, 'salida.mp4'), informe: silent ? {} : { composicion: report(composicion) } }] };
  },
});

function project() {
  const root = temp('project');
  cpSync(fileURLToPath(new URL('../examples/demo-channel', import.meta.url)), root, { recursive: true, filter: (path) => !/[\\/](out|qa-input|tall-tree|venus-day)$/.test(path) });
  const item = join(root, 'work', 'glass-rain');
  const plan = JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8'));
  mkdirSync(join(root, 'art'));
  writeFileSync(join(root, 'art', 'rain.mp4'), 'a clip');
  writeFileSync(join(root, 'art', 'rain.mp4.license.json'), '{"license":"CC0-1.0","source":"drawn by this test"}');
  writeFileSync(join(item, 'render-plan.json'), JSON.stringify({ ...plan, scenes: plan.scenes.map((s) => ({ ...s, layers: [{ type: 'clip', asset: 'art/rain.mp4' }, { type: 'caption' }] })) }));
  const said = [];
  const about = (lines) => lines.filter((line) => /composition|centered/.test(line));
  return {
    root, item, scene: plan.scenes[0].scene,
    make: (made, more, onEnd = (lines) => said.splice(0, said.length, ...lines)) => renderItem(root, 'glass-rain', { engine: 'shorts-engine', tts: 'tone', load: async () => engine(made, more), onEnd }),
    said,
    check: () => { const { errors, notes } = checkWork(root, { id: 'glass-rain' }); return { errors: about(errors), notes: about(notes) }; },
  };
}

test('render and check say the same, from what the engine reports in its own words', async () => {
  const p = project();
  const made = film([title(), caption({ x: 480 })], { id: p.scene, warnings: [{ code: 'NEW_CODE', scene: p.scene, message: 'Only here.' }] });
  await p.make(made);
  const line = `scene ${p.scene}, 1.0 s: "until spring" is centered at x=480, the frame at 540 (limit 8)`;
  const { errors, notes } = p.check();
  assert.deepEqual([errors, notes], [[`work/glass-rain/out/composition.json: ${line}`], []]);
  assert.deepEqual(p.said.slice(0, -1), [`warning: scene ${p.scene}: Only here. [NEW_CODE]`, `problem: ${line}`]);
  const kept = JSON.parse(readFileSync(join(p.item, 'out', 'composition.json'), 'utf8'));
  assert.deepEqual(kept.scenes[0].pictures[0].source, 'art/rain.mp4');
  assert.deepEqual(kept.scenes[0].texts.map((t) => [t.kind, t.block]), [['title', 'main'], ['caption', 'caption']]);

  // Of another video, it says nothing about this one.
  const video = join(p.item, 'out', 'video.mp4');
  writeFileSync(video, Buffer.concat([readFileSync(video), Buffer.from('x')]));
  assert.deepEqual(p.check().errors, [`work/glass-rain/out/composition.json: ${NOT_MEASURED}: out/composition.json is of another video. Render again, with a shorts-engine that reports it`]);
});

test('what the new engine says of a number and of an edge comes with the names of the plan', async () => {
  const p = project();
  const message = 'Output vertical, Scene s, Value 7 — The number 7 shares the screen with captions of other words, because the voice goes on before it has been up long enough to read. Check that both can be read, or give the number its own sentence.';
  await p.make(film([title(), caption()], { id: p.scene, warnings: [{ code: 'NUMERO_CON_SUBTITULOS', scene: p.scene, message }] }));
  assert.equal(p.said[0], `warning: scene ${p.scene}: the voice goes on before the number can be read, so the captions show too. Give the number its own sentence in "narration". [NUMERO_CON_SUBTITULOS]`);
  const edge = { codigo: 'TEXTO_SOBRE_BORDE', escena: 's1', id: 'subtitulo-0', imagen: 'image-1', ingles: 'Output vertical, Scene s1, Image image-1 — Text sits on the edge of the picture image-1, which does not fill the height of the frame, so half of it is over the picture and half over the blurred fill. Let the picture fill the frame (modo llena), crop it with recorte so it is taller, or move the text with lugar or estilo.lugar.' };
  assert.match(describe(edge, { scenes: [{ id: 's1' }] }, { images: { 'image-1': 'art/wide.png' } }), /^scene s1, layer image \(art\/wide\.png\): TEXTO_SOBRE_BORDE: .* Give the picture "fit": "fill", or a "crop" that leaves it taller, or move the captions with "captions\.position"\.$/);
});

test('an engine that does not report the composition is not taken as good, nor its video rejected once published', async () => {
  const p = project();
  const made = film([title(), caption({ x: 480 })], { id: p.scene });
  const publish = (videoSha256) => writeFileSync(join(p.item, 'publication.json'), JSON.stringify({ id: 'glass-rain', results: [{ platform: 'youtube', status: 'published', videoSha256, at: '2026-01-15T12:00:00Z', url: 'https://example.com/v' }] }));
  const hash = () => JSON.parse(readFileSync(join(p.item, 'out', 'render-log.json'), 'utf8')).videoSha256;
  await p.make(made);
  publish(hash());
  assert.deepEqual(p.check(), { errors: [], notes: ['work/glass-rain: the composition of this video has 1 kind(s) of problem by today\'s limits'] });
  rmSync(join(p.item, 'publication.json'));

  // Nor when none of its texts could be measured.
  await p.make(film([title(), caption({ end: 50 })], { ...CROWDED, id: p.scene }));
  publish(hash());
  assert.deepEqual(p.check(), { errors: [], notes: ['work/glass-rain: the composition of this video has 1 kind(s) of problem by today\'s limits'] });
  rmSync(join(p.item, 'publication.json'));

  // The record of the video before does not stay behind.
  await p.make(made, { silent: true });
  const reason = `${NOT_MEASURED}: the shorts-engine that made it does not report it, or not in a way this version of ShortForge reads`;
  assert.deepEqual(p.check(), { errors: [`work/glass-rain/out/composition.json: ${reason}. Render again, with a shorts-engine that reports it`], notes: [] });
  assert.equal(p.said[0], `problem: ${reason}`);
  publish(hash());
  assert.deepEqual(p.check(), { errors: [], notes: ['work/glass-rain: the composition of this video was not measured: the shorts-engine that made it does not report it, or not in a way this version of ShortForge reads'] });
});

test('approve refuses a video whose composition fails or was not measured', async () => {
  const p = project();
  const refused = () => {
    passBlindQa(p.root, 'glass-rain');
    const error = (() => { try { approve(p.root, 'glass-rain', { by: 'owner', platforms: ['youtube'], warn: () => {} }); return ''; } catch ({ message }) { return message; } })();
    return error.split('\n').filter((line) => line.includes('composition.json'));
  };
  const approval = join(p.item, 'approval.json');
  const bad = film([title(), caption({ x: 480 })], { id: p.scene });
  await p.make(bad);
  const fault = `work/glass-rain/out/composition.json: scene ${p.scene}, 1.0 s: "until spring" is centered at x=480, the frame at 540 (limit 8)`;
  assert.deepEqual(refused(), [fault]);
  assert.equal(existsSync(approval), false);
  assert.deepEqual(p.check().errors, [fault], 'trying to approve does not settle it');

  await p.make(bad, { silent: true });
  assert.equal(refused().length, 1);
  assert.match(refused()[0], /the composition was not measured/);
  assert.equal(existsSync(approval), false);

  // The engine says it is right, and nothing in the video backs it.
  await p.make(film([title(), caption({ end: 50 })], { ...CROWDED, id: p.scene }));
  assert.equal(refused().length, 1);
  assert.match(refused()[0], /the composition was not measured: no text could be found/);
  assert.equal(existsSync(approval), false);

  // One that is right has nothing of this against it.
  await p.make(film([title(), caption()], { id: p.scene }));
  assert.deepEqual(refused(), []);

  // One approved before this control can be approved again, as when its publish plan changes.
  await p.make(bad);
  const { videoSha256 } = JSON.parse(readFileSync(join(p.item, 'out', 'composition.json'), 'utf8'));
  writeFileSync(approval, JSON.stringify({ id: 'glass-rain', approvedBy: 'owner', approvedAt: '2026-01-15T12:00:00Z', video: 'out/video.mp4', videoSha1: '0'.repeat(40), videoSha256, platforms: ['youtube'] }));
  assert.deepEqual(refused(), []);
});

test('a report of another shape, or lines that cannot be said, do not lose the video', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = project();
  const made = film([title(), caption()], { id: p.scene });
  for (const report of [({ cuadro, ...rest }) => rest, (whole) => ({ ...whole, version: 2 }), (whole) => ({ ...whole, avisos: 7 }), (whole) => ({ ...whole, escenas: [{ id: 'x' }] }), (whole) => ({ ...whole, colores: {} })]) {
    const { mp4 } = await p.make(made, { report });
    assert.ok(existsSync(mp4));
    assert.match(p.said[0], /^problem: the composition was not measured/, String(report));
    assert.match(p.said.at(-1), /^Rendered in /);
    assert.match(p.check().errors.join('\n'), /the composition was not measured/, String(report));
  }
  const error = await p.make(made, {}, () => { throw new Error('no screen'); }).then(() => assert.fail('it said them'), (e) => e);
  assert.equal(error.message, 'no screen', 'not "the render failed", as it did not');
  assert.deepEqual(p.check().errors, []);
});
