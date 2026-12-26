// What "check" rejects in a rendered video, and the loudness a channel asks for.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { loadPlatform } from '../cli/lib/platforms.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { loadLoudness } from '../cli/lib/source.mjs';
import { ffmpeg, probe } from '../engine/ffmpeg.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'sf-reject-'));
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const json = (path) => JSON.parse(readFileSync(join(item, path), 'utf8'));
const save = (path, data) => writeFileSync(join(item, path), JSON.stringify(data));
const config = (text) => writeFileSync(join(project, 'shortforge.config.yaml'), text);
const sha256 = (path) => createHash('sha256').update(readFileSync(join(item, path))).digest('hex');
const check = () => checkWork(project, { id: 'venus-day' });
after(() => rmSync(project, { recursive: true, force: true }));

PROVIDERS.tone = {
  async synthesize() {
    const samples = Float32Array.from({ length: 24000 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 440 * i) / 24000));
    return { samples, sampleRate: 24000 };
  },
};

let seconds;
before(async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  seconds = json('render-plan.json').scenes.reduce((sum, s) => sum + s.seconds, 0);
});

// Puts another file in place of the render, with the text boxes tied to it, so
// that "check" rejects it for what it is and not for being another video.
function video({ size = '1080x1920', fps = 30, length = seconds, sound = 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000', marks } = {}) {
  const audio = sound ? ['-f', 'lavfi', '-i', `${sound}`, '-c:a', 'aac', '-t', String(length)] : [];
  ffmpeg(['-y', '-f', 'lavfi', '-i', `color=black:s=${size}:r=${fps}`, ...audio,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ...(marks ? ['-vf', `setparams=${marks}`] : []), '-t', String(length), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
}
const only = (pattern) => {
  const { errors } = check();
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], pattern);
};

test('the stand-in video passes, so each case below fails for its own reason', () => {
  video();
  assert.deepEqual(check().errors, []);
});

// The stand-in encodes as the engine does, or with the marks a case asks for.
const MARKS = 'range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';
const colorNotes = () => check().notes.filter((note) => note.includes('color mark'));

test('a video with the four color marks passes with no word about color', () => {
  video({ marks: MARKS });
  assert.deepEqual(check().errors, []);
  assert.deepEqual(colorNotes(), []);
});

test('a video rendered before the marks only warns, so it is not locked', () => {
  // Exactly the encoding the engine used until now: RGBA in, nothing marked.
  ffmpeg(['-y', '-f', 'lavfi', '-i', `color=red:s=1080x1920:r=30,format=rgba`, '-f', 'lavfi', '-i', 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(seconds), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
  assert.deepEqual(check().errors, []);
  const [note, ...others] = colorNotes();
  assert.equal(others.length, 0);
  assert.match(note, /no color mark for .*matrix, primaries, transfer.*render again/);
});

test('a video marked in part warns about what is missing', () => {
  video({ marks: 'range=tv:colorspace=bt709' });
  assert.deepEqual(check().errors, []);
  assert.match(colorNotes().join(), /no color mark for primaries, transfer,/);
});

test('a wrong color mark is rejected', () => {
  for (const [from, to, said] of [
    ['range=tv', 'range=pc', /color is marked range pc, expected range tv/],
    ['colorspace=bt709', 'colorspace=smpte170m', /color is marked matrix smpte170m, expected matrix bt709/],
    ['color_primaries=bt709', 'color_primaries=bt470bg', /color is marked primaries bt470bg, expected primaries bt709/],
    ['color_trc=bt709', 'color_trc=smpte170m', /color is marked transfer smpte170m, expected transfer bt709/],
  ]) {
    video({ marks: MARKS.replace(from, to) });
    only(said);
  }
});

test('a wrong resolution is rejected', () => {
  video({ size: '720x1280' });
  only(/out\/video\.mp4: resolution is 720x1280, expected 1080x1920/);
});

test('a frame rate other than the plan is rejected', () => {
  video({ fps: 25 });
  only(/out\/video\.mp4: frame rate is 25 fps, the plan says 30/);
});

test('a duration outside what the platform takes is rejected', () => {
  const folder = join(project, 'channel', 'platforms');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'youtube-shorts.json'), JSON.stringify({ ...loadPlatform(project, 'youtube-shorts'), seconds: { min: 3, max: 4 } }));
  video();
  only(/out\/video\.mp4: duration [\d.]+s is outside 3-4s/);
  rmSync(folder, { recursive: true });
});

test('a duration other than the plan is rejected', () => {
  video({ length: seconds + 2 });
  only(/out\/video\.mp4: duration [\d.]+s does not match the plan/);
});

test('a video with no audio stream is rejected', () => {
  video({ sound: null });
  only(/out\/video\.mp4: loudness: there is no audio stream/);
});

test('a silent audio stream under a real voice is rejected for its loudness', () => {
  video({ sound: 'anullsrc=r=48000:cl=mono' });
  only(/out\/video\.mp4: loudness is \S+ LUFS, expected -14 \+\/- 1/);
});

test('the channel chooses the loudness: the mix, check and the QA metadata follow it', async () => {
  config('audio:\n  lufs: -20\n');
  const { mp4 } = await renderItem(project, 'venus-day', { tts: 'tone' });
  const { lufs } = probe(mp4);
  assert.ok(Math.abs(lufs + 20) <= 1, `${lufs} LUFS`);
  assert.deepEqual(check().errors, []);
  assert.equal(JSON.parse(readFileSync(join(prepareQa(project, 'venus-day'), 'video.json'), 'utf8')).targetLufs, -20);
  config('audio:\n  lufs: -14\n');
  assert.match(check().errors.join(), /loudness is \S+ LUFS, expected -14/);
  for (const bad of ['audio:\n  lufs: loud\n', 'audio:\n  lufs: -2\n', 'audio:\n  volume: -16\n', 'audio: -16\n']) {
    config(bad);
    await assert.rejects(renderItem(project, 'venus-day', { tts: 'tone' }), /shortforge\.config\.yaml: audio/, bad);
    assert.match(check().errors.join(), /shortforge\.config\.yaml: audio/, bad);
  }
  rmSync(join(project, 'shortforge.config.yaml'));
});

test('a number written in words with no fact cited is a warning, in English and Spanish', () => {
  const original = json('script.json');
  const said = (language, narration, facts = []) => {
    save('script.json', { ...original, language, scenes: original.scenes.map((s) => (s.id === 's3' ? { ...s, narration, onScreen: 'Orbit', facts } : s)) });
    const { errors, notes } = check();
    assert.ok(!errors.join().includes('script.json'), errors.join('\n'));
    return notes.filter((note) => note.includes('in words'));
  };
  for (const [language, narration, word] of [
    ['en', 'It goes round in about two hundred days.', 'two'],
    ['en', 'Thousands of them circle the Sun.', 'Thousands'],
    ['es', 'Tarda doscientos días en dar la vuelta.', 'doscientos'],
    ['es-AR', 'Dura dieciséis horas.', 'dieciséis'],
  ]) {
    const [note, ...others] = said(language, narration);
    assert.equal(others.length, 0);
    assert.match(note, new RegExp(`scene s3 states a number in words \\("${word}"\\) without citing a fact`));
    assert.deepEqual(said(language, narration, ['f2']), []);
  }
  assert.deepEqual(said('en', 'No one knows why, once you look: someone often does.'), []);
  assert.deepEqual(said('es', 'Uno de los planetas, una vez más, en un milenio.'), []);
  // Everything shown counts, as it does for figures.
  for (const field of ['onScreen', 'note', 'label']) {
    save('script.json', { ...original, language: 'es', scenes: original.scenes.map((s) => (s.id === 's3' ? { ...s, narration: 'La órbita.', onScreen: 'Órbita', facts: [], [field]: 'DOSCIENTOS DÍAS' } : s)) });
    assert.match(check().notes.join('\n'), /scene s3 states a number in words \("DOSCIENTOS"\)/, field);
  }
  save('script.json', original);
});

test('audio.lufs takes -30 to -8 and nothing quieter or louder', () => {
  for (const lufs of [-30, -8]) {
    config(`audio:\n  lufs: ${lufs}\n`);
    assert.equal(loadLoudness(project), lufs);
  }
  for (const lufs of [-60, -30.5, -7.5]) {
    config(`audio:\n  lufs: ${lufs}\n`);
    assert.throws(() => loadLoudness(project), /audio\.lufs must be a number from -30 to -8/, String(lufs));
  }
  rmSync(join(project, 'shortforge.config.yaml'));
});

test('two texts that cover each other are rejected, unless the video was already approved', () => {
  video({ marks: MARKS });
  const boxes = json('out/textBoxes.json');
  const plan = json('render-plan.json');
  // The label and the title as the engine placed them, then the label pushed into the title.
  const title = boxes.boxes.find((b) => b.kind === 'text');
  const label = { ...title, kind: 'label', text: 'WIND', size: 36, y: title.y - 24, height: 44 };
  // Listed before the title: that is the order they are drawn in.
  const withLabel = (change, others = boxes.boxes) => save('out/textBoxes.json', { ...boxes, boxes: [{ ...label, ...change }, ...others] });
  const picture = (on) => save('render-plan.json', on ? { ...plan, scenes: plan.scenes.map((s) => ({ ...s, layers: [{ type: 'image', asset: 'work/venus-day/assets/p.png' }, ...s.layers] })) } : plan);
  const overlaps = () => {
    const { errors, notes } = check();
    return [errors, notes].map((list) => list.filter((line) => /drawn over each other|boxes of .* cross/.test(line)));
  };
  try {
    // 20 px into the title's box, above its letters, with nothing behind them.
    withLabel({});
    let [errors, notes] = overlaps();
    assert.deepEqual(errors, []);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /the boxes of label "WIND" and text ".+" cross, \d+ px across and 20 px down, but neither covers the other/);

    // Over a picture the title has a plate, and it covers those letters.
    picture(true);
    [errors, notes] = overlaps();
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], new RegExp(`scene ${title.scene}: label "WIND" and text ".+" are drawn over each other, \\d+ px across and 20 px down: .*title's "size"`));
    assert.deepEqual(notes, []);
    picture(false);

    // Lower down, letters fall on letters, picture or not.
    withLabel({ y: title.y + 40 });
    assert.equal(overlaps()[0].length, 1);
    // The title's size is advised only when one of the two is the title.
    withLabel({ y: title.y + 40 }, [{ ...label, text: 'MORE', y: title.y + 44 }]);
    [errors] = overlaps();
    assert.equal(errors.length, 1);
    assert.doesNotMatch(errors[0], /title/);

    // Touching is not over, and neither is a text that comes after the other left.
    withLabel({ y: title.y - 44 });
    assert.deepEqual(overlaps(), [[], []]);
    withLabel({ y: title.y + 40, start: seconds, end: seconds + 1 });
    assert.deepEqual(overlaps(), [[], []]);

    withLabel({ y: title.y + 40 });
    save('approval.json', {
      id: 'venus-day', approvedBy: 'test', approvedAt: '2027-01-01T00:00:00Z', video: 'out/video.mp4',
      videoSha1: createHash('sha1').update(readFileSync(join(item, 'out', 'video.mp4'))).digest('hex'),
      videoSha256: sha256('out/video.mp4'), platforms: ['youtube'],
    });
    const [spared, told] = overlaps();
    assert.deepEqual(spared, []);
    assert.equal(told.length, 1);
    // What "approve" asks while it writes a first approval.
    assert.ok(checkWork(project, { id: 'venus-day', approvalBefore: null }).errors.some((line) => line.includes('drawn over each other')));
  } finally {
    rmSync(join(item, 'approval.json'), { force: true });
    save('out/textBoxes.json', boxes);
    save('render-plan.json', plan);
  }
});
