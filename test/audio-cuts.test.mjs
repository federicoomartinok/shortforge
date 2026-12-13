// Your own recording stays whole: scene changes and captions follow its pauses.
// The signal is bursts of speech-like sound with pauses whose times are known.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { mix, writeWav } from '../engine/audio.mjs';

const RATE = 48000;
const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'sf-cuts-'));
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const json = (path) => JSON.parse(readFileSync(join(item, path), 'utf8'));
after(() => rmSync(project, { recursive: true, force: true }));

// Two sentences in s1 and s4, one in s2 and s3 (as in the example).
const script = json('script.json');
script.scenes[0].narration = 'Venus turns very slowly. One spin takes longer than its year.';
script.scenes[3].narration = 'The year ends first. The planet has not finished a turn.';
writeFileSync(join(item, 'script.json'), JSON.stringify(script));

// When the voice speaks, in seconds, written by hand. Between them it is quiet.
const SPEECH = [
  [0, 2.2], // s1, first sentence
  [2.6, 3.6], // s1, second sentence
  [4.3, 5.9], // s2
  [6.3, 8.1], // s3
  [8.35, 9.8], // s4, first sentence
  [10.3, 12], // s4, second sentence
];
const PAUSES = SPEECH.slice(1).map(([start], i) => [SPEECH[i][1], start]);

// Voiced harmonics with a short closure every 350 ms, as inside real words,
// over faint room noise.
function record(name, speech) {
  let seed = 1;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.002;
  };
  const samples = Float32Array.from({ length: RATE * 12 }, (_, i) => {
    const time = i / RATE;
    const burst = speech.find(([start, end]) => time >= start && time < end);
    if (!burst || (time - burst[0]) % 0.35 > 0.29) return noise();
    return [150, 300, 450, 1200].reduce((sum, hz, n) => sum + (0.2 / (n + 1)) * Math.sin(2 * Math.PI * hz * time), 0) + noise();
  });
  const file = join(project, name);
  writeWav(file, samples, RATE);
  return file;
}

// The samples of a WAV file, whatever other chunks it carries.
function pcm(file) {
  const wav = readFileSync(file);
  for (let at = 12; at < wav.length; at += 8 + wav.readUInt32LE(at + 4)) {
    if (wav.toString('ascii', at, at + 4) === 'data') return wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
  }
  throw new Error(`no data in ${file}`);
}

const within = (time, [start, end]) => time >= start && time <= end;
const starts = (scenes) => scenes.map((_, i) => scenes.slice(0, i).reduce((sum, s) => sum + s.seconds, 0));
const captions = (scene) => json('out/textBoxes.json').boxes.filter((b) => b.scene === scene && b.kind === 'caption');

test('the recording comes out whole: nothing is inserted or lost', async () => {
  const wav = record('own.wav', SPEECH);
  await renderItem(project, 'venus-day', { audio: wav });
  const plan = json('render-plan.json');
  const slices = plan.scenes.map((s) => join(item, s.audio));
  assert.ok(Buffer.concat(slices.map(pcm)).equals(pcm(wav)), 'the scene files, one after another, are not the recording');
  // The track before loudness and encoding.
  const out = join(project, 'mix.wav');
  mix(plan.scenes.map((s, i) => ({ audioFile: slices[i], seconds: s.seconds })), out, plan.fps);
  assert.ok(pcm(`${out}.joined.wav`).equals(pcm(wav)), 'the mixed track is not the recording');
});

test('scene changes and sentence ends land in the pauses of the recording', () => {
  const at = starts(json('render-plan.json').scenes);
  assert.ok(within(at[1], PAUSES[1]), `s2 starts at ${at[1]}`);
  assert.ok(within(at[2], PAUSES[2]), `s3 starts at ${at[2]}`);
  assert.ok(within(at[3], PAUSES[3]), `s4 starts at ${at[3]}`);
  assert.ok(within(captions('s1')[0].end, PAUSES[0]), `s1 first sentence ends at ${captions('s1')[0].end}`);
  assert.ok(within(captions('s4')[0].end, PAUSES[4]), `s4 first sentence ends at ${captions('s4')[0].end}`);
  const { errors, notes } = checkWork(project);
  assert.deepEqual(errors, []);
  assert.doesNotMatch(notes.join('\n'), /estimated/);
});

test('pauses that do not match the sentences leave that scene estimated, and check says so', async () => {
  // A third pause inside s4, and none between the two sentences of s1.
  const speech = [[0, 3.6], ...SPEECH.slice(2, 5), [10.3, 10.9], [11.2, 12]];
  await renderItem(project, 'venus-day', { audio: record('uneven.wav', speech) });
  const [first, second] = captions('s1');
  const scene = json('render-plan.json').scenes[0].seconds;
  // As before: in proportion to the letters of each caption.
  assert.ok(Math.abs(first.end - (scene * first.text.length) / (first.text.length + second.text.length)) < 0.01);
  assert.match(checkWork(project).notes.join('\n'), /caption timing is estimated in scene s1, s4/);
});

test('with no pause at all, the cuts stay where the words put them', async () => {
  await renderItem(project, 'venus-day', { audio: record('nonstop.wav', [[0, 12]]) });
  const at = starts(json('render-plan.json').scenes);
  const words = script.scenes.map((s) => s.narration.split(/\s+/).length);
  const all = words.reduce((a, b) => a + b, 0);
  for (let i = 1; i < at.length; i += 1) {
    const estimate = (12 * words.slice(0, i).reduce((a, b) => a + b, 0)) / all;
    assert.ok(Math.abs(at[i] - estimate) <= 1 / 30, `scene ${i + 1} starts at ${at[i]}, expected ${estimate}`);
  }
});
