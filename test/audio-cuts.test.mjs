// Your own recording stays whole, as one track, and scenes change at its pauses.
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
import { probe } from '../engine/ffmpeg.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';
import { needsFfmpeg } from '../scripts/needs-ffmpeg.mjs';

const RATE = 48000;
const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'sf-cuts-'));
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const json = (path) => JSON.parse(readFileSync(join(item, path), 'utf8'));
after(() => rmSync(project, { recursive: true, force: true }));

// When the voice speaks, in seconds, written by hand. Between them it is quiet.
const SPEECH = [
  [0, 3.6], // s1
  [4.3, 5.9], // s2
  [6.3, 8.1], // s3
  [8.35, 12], // s4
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

test('the recording comes out whole, as one track: nothing is inserted or lost', needsFfmpeg, async () => {
  const wav = record('own.wav', SPEECH);
  await renderItem(project, 'venus-day', { audio: wav });
  const plan = json('render-plan.json');
  assert.equal(plan.track, 'out/audio/recording.wav');
  assert.deepEqual(plan.scenes.filter((s) => s.audio), []);
  const track = join(item, plan.track);
  assert.ok(pcm(track).equals(pcm(wav)), 'the kept track is not the recording');
  // The track before loudness and encoding.
  const out = join(project, 'mix.wav');
  const frames = Math.round(plan.scenes.reduce((sum, s) => sum + s.seconds, 0) * plan.fps);
  assert.equal(frames, 12 * plan.fps);
  mix([], out, { track, frames, fps: plan.fps });
  assert.ok(pcm(`${out}.joined.wav`).equals(pcm(wav)), 'the mixed track is not the recording');
});

test('scene changes land in the pauses of the recording', needsFfmpeg, () => {
  const at = starts(json('render-plan.json').scenes);
  assert.ok(within(at[1], PAUSES[0]), `s2 starts at ${at[1]}`);
  assert.ok(within(at[2], PAUSES[1]), `s3 starts at ${at[2]}`);
  assert.ok(within(at[3], PAUSES[2]), `s4 starts at ${at[3]}`);
  assert.deepEqual(checkWork(project).errors, []);
});

test('with no pause at all, the changes stay where the words put them', needsFfmpeg, async () => {
  await renderItem(project, 'venus-day', { audio: record('nonstop.wav', [[0, 12]]) });
  const at = starts(json('render-plan.json').scenes);
  const words = json('script.json').scenes.map((s) => s.narration.split(/\s+/).length);
  const all = words.reduce((a, b) => a + b, 0);
  for (let i = 1; i < at.length; i += 1) {
    const estimate = (12 * words.slice(0, i).reduce((a, b) => a + b, 0)) / all;
    assert.ok(Math.abs(at[i] - estimate) <= 1 / 30, `scene ${i + 1} starts at ${at[i]}, expected ${estimate}`);
  }
});

test('the video lasts as long as the recording', needsFfmpeg, async () => {
  const { mp4 } = await renderItem(project, 'venus-day', { audio: record('length.wav', SPEECH) });
  assert.ok(Math.abs(probe(mp4).seconds - 12) <= 1 / 30, `${probe(mp4).seconds}s`);
});

test('separate takes, one per scene, keep their pause of 0.3 s', needsFfmpeg, async () => {
  PROVIDERS.second = { async synthesize() { return { samples: new Float32Array(24000), sampleRate: 24000 }; } };
  await renderItem(project, 'venus-day', { tts: 'second' });
  assert.deepEqual(json('render-plan.json').scenes.map((s) => s.seconds), [1.3, 1.3, 1.3, 1.3]);
});

test('your own recording is levelled to the loudness the channel asks for', needsFfmpeg, async () => {
  const config = join(project, 'shortforge.config.yaml');
  writeFileSync(config, 'audio:\n  lufs: -20\n');
  const { mp4 } = await renderItem(project, 'venus-day', { audio: record('quiet.wav', SPEECH) });
  const { lufs } = probe(mp4);
  assert.ok(Math.abs(lufs + 20) <= 1, `${lufs} LUFS`);
  assert.deepEqual(checkWork(project).errors, []);
  rmSync(config);
});

test('check says which scene changes are estimates, for lack of a pause near them', needsFfmpeg, async () => {
  const estimates = () => checkWork(project).notes.filter((note) => note.includes('starts at an estimate'));
  await renderItem(project, 'venus-day', { audio: record('paused.wav', SPEECH) });
  assert.deepEqual(estimates(), []);
  // The only pause sits between the first two scenes.
  await renderItem(project, 'venus-day', { audio: record('one.wav', [[0, 3.6], [4.3, 12]]) });
  const notes = estimates().join('\n');
  assert.doesNotMatch(notes, /scene s2 /);
  assert.match(notes, /scene s3 starts at an estimate: .*inside a word/);
  assert.match(notes, /scene s4 starts at an estimate/);
});
