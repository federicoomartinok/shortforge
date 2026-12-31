// "check" refuses what "render" would refuse later, before there is a voice:
// an anchor the engine cannot read and a region that leaves the safe area.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('a region of a picture that moves is a note, as the scene may be longer with the real voice', async (t) => {
  // Long enough for the zoom to take the region past the margin.
  narrate('A small seed sleeps under the snow all winter and wakes when the warm rain comes back to the forest.');
  t.after(() => narrate(usual));
  planned(picture({ protect: { x: 0.1, y: 0.18, width: 0.72, height: 0.25 }, move: { type: 'in', speed: 2 } }));
  const { errors, notes } = await preflight(root);
  assert.deepEqual(errors, []);
  assert.equal(notes.length, 1, notes.join('\n'));
  assert.match(notes[0], /REGION_FUERA: .*scenes\[0\]\.layers\[1\]\.protect\. This depends on how long the voice makes the scene, so "render" may take it\.$/);
});

test('a panned picture refused with a fast timing and taken with a slow voice is only a note', async (t) => {
  const narration = 'one two three four five six seven eight nine ten eleven twelve';
  narrate(narration);
  t.after(() => narrate(usual));
  const pan = { type: 'image', asset: 'work/leaf/assets/pan.png', fit: 'fill', protect: { x: 0.221, y: 0.088, width: 0.341, height: 0.051 }, move: { type: 'right', speed: 2 } };
  writeFileSync(join(root, pan.asset), createCanvas(1080, 2100).toBuffer('image/png'));
  writeFileSync(join(root, `${pan.asset}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  planned(pan);
  // The margins this plan was found with.
  const profiles = join(root, 'channel', 'platforms');
  mkdirSync(profiles, { recursive: true });
  writeFileSync(join(profiles, 'common.json'), JSON.stringify({ name: 'common', safeArea: { top: 220, right: 180, bottom: 400, left: 60 }, seconds: { min: 3, max: 90 } }));
  t.after(() => rmSync(join(root, 'channel'), { recursive: true }));
  const { errors, notes } = await preflight(root);
  assert.deepEqual(errors, []);
  assert.match(notes.join('\n'), /REGION_FUERA: .* so "render" may take it\./);
  // The engine takes the same plan when the words last longer.
  const script = { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ id: 'dense', narration, visual: 'v' }] };
  const asked = translate({ id: 'leaf', script, layers: [[pan, { type: 'caption' }]], fps: 30, lufs: -14, voice: 'file', safeArea: { top: 220, right: 180, bottom: 400, left: 60 } });
  const words = { 'scene-1': narration.split(' ').map((palabra, k) => ({ palabra, inicio: k * 38400, fin: k * 38400 + 34560 })) };
  await engine.chequear(asked.request, { palabras: words, imagenes: locate(asked, root, 'leaf').pictures });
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

test('clips are asked about as pictures of their size, so none is read by the engine', async () => {
  const clip = 'work/leaf/assets/c.mp4';
  // Wider than the frame, so a picture of another size would be judged another way.
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1920x1080:r=30:d=4', '-pix_fmt', 'yuv420p', join(root, clip)]);
  writeFileSync(join(root, `${clip}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  const film = (more) => ({ type: 'clip', asset: clip, fit: 'fill', ...more });
  const sent = [];
  const load = async () => ({ chequear: (request, options) => { sent.push(options); return engine.chequear(request, options); } });
  planned(film({ start: 1, speed: 2, freeze: true }), film({ at: '@90' }));
  const anchored = await preflight(root, { load });
  assert.equal(anchored.errors.length, 1, anchored.errors.join('\n'));
  assert.match(anchored.errors[0], /layer clip: ANCLA_INVALIDA: .*scenes\[0\]\.layers\[2\]\.at /);
  planned(film({ protect: { x: 0.01, y: 0.2, width: 0.3, height: 0.3 } }));
  const outside = await preflight(root, { load });
  assert.match(outside.errors.join('\n'), /layer clip \(work\/leaf\/assets\/c\.mp4\): REGION_FUERA: /);
  assert.ok(sent.length && sent.every((options) => !options.clips));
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

// What the engine is asked for by the same plan, to see that it refuses it too.
const margins = { top: 220, right: 180, bottom: 400, left: 60 };
const request = (scene, layers) => translate({ id: 'leaf', script: { id: 'leaf', title: 'Leaf', language: 'en', scenes: [scene] }, layers: [layers], fps: 30, lufs: -14, voice: 'file', safeArea: margins });
const onEngine = (asked, narration) => engine.chequear(asked.request, {
  palabras: { 'scene-1': narration.split(' ').map((palabra, k) => ({ palabra, inicio: k * 12000, fin: k * 12000 + 10800 })) },
  imagenes: locate(asked, root, 'leaf').pictures,
});

test('a "highlight" without the punctuation of its word is refused, with what to write', async (t) => {
  const narration = 'Why does ice float?';
  const scene = { id: 'dense', narration, onScreen: narration, visual: 'v' };
  const save_ = () => save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes: [scene] });
  save_();
  t.after(() => narrate(usual));
  const lit = (highlight) => [picture(middle), { type: 'text', highlight }, { type: 'caption' }];
  planned(...lit('float').slice(0, -1));
  const { errors, notes } = await preflight(root);
  assert.deepEqual(notes, []);
  assert.deepEqual(errors, ['work/leaf/render-plan.json: scene dense, layer text: "highlight" must be words of the "onScreen" text, in the same order: "float" is not in it. Punctuation is part of the word: write "float?". In render-plan.json: scenes[0].layers[2].highlight.']);
  // "render" stops there too, and offers no other engine for a typo.
  assert.throws(() => request(scene, lit('float')), (error) => /"float" is not in it/.test(error.message) && !/usual engine/.test(error.message));
  const asked = request(scene, lit('float?'));
  await onEngine(asked, narration);
  asked.request.escenas[0].parametros.destacado = 'float';
  await assert.rejects(onEngine(asked, narration), /DESTACADO_NO_ENCONTRADO/);
  planned(...lit('float?').slice(0, -1));
  assert.deepEqual(await preflight(root), { errors: [], notes: [] });
});

test('a region 0.7 px past a margin is refused with the side, and passes once corrected', async () => {
  const wide = (width) => picture({ protect: { x: 0.056, y: 0.297, width, height: 0.26 } });
  const scene = { id: 'dense', narration: usual, visual: 'v' };
  planned(wide(0.778)); // 0.056 + 0.778 of 1080 is 900.72, and the margin is at 900
  const { errors } = await preflight(root);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /scene dense, .*REGION_FUERA: .* It goes past the right margin by 1 px or less\. In render-plan\.json: scenes\[0\]\.layers\[1\]\.protect\. It is too wide: the engine takes it with "width": 0\.777\.$/);
  assert.doesNotMatch(errors[0], /engine built-in|take .* out/);
  await assert.rejects(onEngine(request(scene, [wide(0.778), { type: 'caption' }]), usual), /REGION_FUERA/);
  planned(wide(0.777));
  assert.deepEqual(await preflight(root), { errors: [], notes: [] });
  await onEngine(request(scene, [wide(0.777), { type: 'caption' }]), usual);
});

test('a file that is not there yet is noted, and does not hide what else is wrong', async () => {
  const gone = 'work/leaf/assets/later.mp4';
  writeFileSync(join(root, `${gone}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  planned(region(0.6667), { type: 'clip', asset: gone, fit: 'fill', at: '@days' });
  const { errors, notes } = await preflight(root);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /REGION_FUERA/);
  assert.equal(notes.length, 1, notes.join('\n'));
  assert.match(notes[0], /no such file: work\/leaf\/assets\/later\.mp4\. "render" will refuse the video/);
});

test('a small picture, a small clip and a crop outside it are refused', async () => {
  const small = 'work/leaf/assets/small.png';
  writeFileSync(join(root, small), createCanvas(200, 200).toBuffer('image/png'));
  const clip = 'work/leaf/assets/small.mp4';
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=320x240:r=30:d=4', '-pix_fmt', 'yuv420p', join(root, clip)]);
  for (const asset_ of [small, clip]) writeFileSync(join(root, `${asset_}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  for (const [shot, refusal] of [
    [{ type: 'image', asset: small }, /layer image \(work\/leaf\/assets\/small\.png\): IMAGEN_CHICA: .*Image is 200 × 200\./],
    [{ type: 'clip', asset: clip }, /layer clip \(work\/leaf\/assets\/small\.mp4\): CLIP_CHICO: .*Clip is 320 × 240\./],
    [picture({ ...middle, crop: { x: 0.5, y: 0, width: 0.6, height: 1 } }), /RECORTE_INVALIDO: /],
  ]) {
    planned(shot);
    const { errors } = await preflight(root);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], refusal);
  }
});

test('a character the font lacks and colors that cannot be read are refused', async (t) => {
  planned(picture(middle));
  narrate('A seed \u{1F331} grows.');
  t.after(() => narrate(usual));
  assert.match((await preflight(root)).errors.join('\n'), /GLIFO_FALTA: /);
  narrate(usual);
  const config = join(root, 'shortforge.config.yaml');
  writeFileSync(config, 'style:\n  colors: { text: "#111111" }\n');
  t.after(() => rmSync(config));
  assert.match((await preflight(root)).errors.join('\n'), /shortforge\.config\.yaml, style\.colors\.text: COLOR_SIN_CONTRASTE: /);
});

test('music that is not there yet does not hide what else is wrong, with its settings', async () => {
  const music = 'work/leaf/assets/later.wav';
  writeFileSync(join(root, `${music}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  save('render-plan.json', {
    id: 'leaf', width: 1080, height: 1920, fps: 30, engine: 'shorts-engine', voice: { provider: 'file' }, music: { asset: music, volume: -20, start: 1 },
    scenes: [{ scene: 'dense', seconds: 3, layers: [region(0.6667), { type: 'caption' }] }],
  });
  const { errors, notes } = await preflight(root);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /REGION_FUERA/);
  assert.equal(notes.length, 1, notes.join('\n'));
  assert.match(notes[0], /no such file: work\/leaf\/assets\/later\.wav\./);
});

test('a clip that cannot be read is an error of its own, without the path, and the rest is still checked', async () => {
  const broken = 'work/leaf/assets/broken.mp4';
  writeFileSync(join(root, broken), 'not a video');
  writeFileSync(join(root, `${broken}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));
  planned(region(0.6667), { type: 'clip', asset: broken, fit: 'fill' });
  const { errors, notes } = await preflight(root);
  assert.deepEqual(notes, []);
  assert.equal(errors.length, 2, errors.join('\n'));
  assert.match(errors[0], /^work\/leaf\/render-plan\.json: scene dense, layer clip \(work\/leaf\/assets\/broken\.mp4\): CLIP_ILEGIBLE: .* In render-plan\.json: scenes\[0\]\.layers\[2\]\.asset\.$/);
  assert.match(errors[1], /REGION_FUERA/);
  assert.ok(!errors.join('\n').includes(temp));
});

const LICENSE = JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' });
// A clip of one second, licensed, and the line of a plan that shows it.
const filmed = (name, ...args) => {
  const asset_ = `work/leaf/assets/${name}.mp4`;
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=1', '-pix_fmt', 'yuv420p', ...args, '-movflags', '+faststart', join(root, asset_)]);
  writeFileSync(join(root, `${asset_}.license.json`), LICENSE);
  return asset_;
};

test('a clip cut short is named in one line, without a path of this computer', async () => {
  const short = filmed('short');
  const bytes = readFileSync(join(root, short));
  // Its header and the first bytes of its pictures, as after an unfinished download.
  writeFileSync(join(root, short), bytes.subarray(0, bytes.indexOf('mdat') + 44));
  planned({ type: 'clip', asset: short, fit: 'fill' });
  assert.deepEqual(await preflight(root), {
    errors: ['work/leaf/render-plan.json: scene dense, layer clip (work/leaf/assets/short.mp4): CLIP_ILEGIBLE: Its picture could not be read: the file may be cut short. Download or export it again. In render-plan.json: scenes[0].layers[1].asset.'],
    notes: [],
  });
});

test('an HDR clip is refused before the render, and an SDR one is not', async () => {
  for (const [name, transfer] of [['pq', 'smpte2084'], ['hlg', 'arib-std-b67']]) {
    planned({ type: 'clip', asset: filmed(name, '-c:v', 'libx264', '-x264-params', `colorprim=bt2020:transfer=${transfer}:colormatrix=bt2020nc`), fit: 'fill' });
    const { errors } = await preflight(root);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /layer clip \(work\/leaf\/assets\/\w+\.mp4\): CLIP_HDR: .*Export it again as SDR \(BT\.709\)\. In render-plan\.json: scenes\[0\]\.layers\[1\]\.asset\.$/);
  }
  planned({ type: 'clip', asset: filmed('sdr'), fit: 'fill' });
  assert.deepEqual(await preflight(root), { errors: [], notes: [] });
});

const titled = (narration, onScreen) => save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ id: 'dense', narration, visual: 'v', onScreen }] });
const TITLE = /layer text: REGION_TAPADA: .*The title covers the "protect" region\. Shorten "onScreen", use a smaller region or another image for this format\. This depends on which captions the voice puts on screen with the title, so "render" may take it\.$/;

test('a title over a region is a note that says what to change, as a slower voice may move it', async (t) => {
  const narration = 'The Moon. It leaves us a little every year.';
  const onScreen = 'The Moon is moving away';
  titled(narration, onScreen);
  t.after(() => narrate(usual));
  const covered = picture({ protect: { x: 0.35, y: 0.15, width: 0.2, height: 0.3 } });
  planned(covered, { type: 'text' });
  const { errors, notes } = await preflight(root);
  assert.deepEqual(errors, []);
  assert.equal(notes.length, 1, notes.join('\n'));
  assert.match(notes[0], TITLE);
  // The engine takes the same plan from a slower voice that stops after the first sentence.
  const script = { id: 'leaf', title: 'Leaf', language: 'en', scenes: [{ id: 'dense', narration, visual: 'v', onScreen }] };
  const asked = translate({ id: 'leaf', script, layers: [[covered, { type: 'text' }, { type: 'caption' }]], fps: 30, lufs: -14, voice: 'file', safeArea: { top: 220, right: 180, bottom: 400, left: 60 } });
  let at = 0;
  const words = narration.split(' ').map((palabra) => {
    const inicio = at;
    at += palabra.endsWith('.') ? 43200 : 19200; // 0.4 s a word, and 0.5 s more after a sentence
    return { palabra, inicio, fin: inicio + 17280 };
  });
  await engine.chequear(asked.request, { palabras: { 'scene-1': words }, imagenes: locate(asked, root, 'leaf').pictures });
  planned({ ...covered, move: { type: 'in' } }, { type: 'text' });
  assert.match((await preflight(root)).notes.join('\n'), /The title covers .* with the title, and on how long it makes the scene, so "render" may take it\./);
});

test('a title and a caption over the same region are both said, whichever comes first', async (t) => {
  titled(usual, 'How a leaf grows');
  t.after(() => narrate(usual));
  const region = (y, height) => picture({ protect: { x: 0.2, y, width: 0.5, height } });
  // With two pictures, the captions cover the first region before the title covers the second.
  for (const shots of [[region(0.2, 0.55)], [region(0.55, 0.12), region(0.15, 0.4)]]) {
    planned(...shots, { type: 'text' });
    const { errors, notes } = await preflight(root);
    const covered = notes.filter((note) => note.includes('REGION_TAPADA'));
    assert.deepEqual(errors, []);
    assert.equal(covered.length, 2, notes.join('\n'));
    assert.equal(covered.filter((note) => /layer text: .*The title covers /.test(note)).length, 1, covered.join('\n'));
    assert.equal(covered.filter((note) => /layer caption: .*The captions cover /.test(note)).length, 1, covered.join('\n'));
  }
});

test('an FFmpeg that does not work is not blamed on the clip', async (t) => {
  planned({ type: 'clip', asset: filmed('whole'), fit: 'fill' });
  const before = process.env.SHORTFORGE_FFMPEG;
  t.after(() => {
    if (before === undefined) delete process.env.SHORTFORGE_FFMPEG;
    else process.env.SHORTFORGE_FFMPEG = before;
  });
  // A program that runs and always fails, given FFmpeg's arguments.
  process.env.SHORTFORGE_FFMPEG = process.execPath;
  const { errors } = await preflight(root);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /PROCESO_FALLIDO: .*FFmpeg failed during clip decoding\. Check the installation and available disk space, then retry\./);
  assert.ok(!errors[0].includes(process.execPath));
});
