// One short video with background music, made for real with shorts-engine.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkWork } from '../cli/lib/check.mjs';
import { ffmpeg, writeWav } from '../cli/lib/engine.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { recording } from './fixtures/tone-voice.mjs';

const root = mkdtempSync(join(tmpdir(), 'sf-shorts-music-'));
after(() => rmSync(root, { recursive: true, force: true }));
const item = join(root, 'work', 'leaf');
const RATE = 48000;
const PITCH = 3000; // above every tone of the voice

/** How strong one pitch is in the sound of a file, in dB. */
function level(file) {
  const raw = join(root, 'sound.pcm');
  ffmpeg(['-y', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', '-f', 's16le', raw]);
  const data = readFileSync(raw);
  const sound = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
  let [re, im] = [0, 0];
  for (let i = 0; i < sound.length; i += 1) {
    const turn = (2 * Math.PI * PITCH * i) / RATE;
    re += (sound[i] / 32768) * Math.cos(turn);
    im += (sound[i] / 32768) * Math.sin(turn);
  }
  return 20 * Math.log10((2 * Math.hypot(re, im)) / sound.length);
}

test('the music of the plan is heard in the video, under the voice, and stays in the plan', async (t) => {
  mkdirSync(join(item, 'assets'), { recursive: true });
  const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
  const scenes = [{ id: 's1', narration: 'Seeds sleep until spring.', onScreen: 'Seeds sleep', visual: 'A card.' }];
  save('state.json', { id: 'leaf', step: 'scripted', owner: null, blocked: null, updatedAt: '2026-01-15T12:00:00Z', evidence: { step: 'scripted', kind: 'check', ref: 'none' } });
  save('research.json', { id: 'leaf', facts: [{ id: 'f1', claim: 'c', status: 'unverified' }] });
  save('script.json', { id: 'leaf', title: 'Leaf', language: 'en', scenes });
  const music = { asset: 'work/leaf/assets/calm.wav', volume: -16 };
  save('render-plan.json', {
    id: 'leaf', width: 1080, height: 1920, fps: 24, voice: { provider: 'silent' }, music,
    scenes: [{ scene: 's1', seconds: 1, layers: [{ type: 'background' }, { type: 'text' }, { type: 'caption' }] }],
  });
  const song = join(root, music.asset);
  // Shorter than the video, so it also has to repeat.
  writeWav(song, Float32Array.from({ length: RATE * 1.5 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * PITCH * i) / RATE)), RATE);
  writeFileSync(`${song}.license.json`, JSON.stringify({ license: 'CC0-1.0', source: 'made by this test' }));
  const voice = join(root, 'voice.wav');
  recording(voice, scenes);

  const { mp4 } = await renderItem(root, 'leaf', { engine: 'shorts-engine', audio: voice });
  assert.deepEqual(JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8')).music, music);
  // Length is up to the platform, and this one is as short as it can be.
  assert.deepEqual(checkWork(root, { id: 'leaf' }).errors.filter((e) => !/duration/.test(e)), []);
  // The built-in engine has no music. Asking for it does not spoil this video.
  const before = checkWork(root, { id: 'leaf' }).errors;
  await assert.rejects(renderItem(root, 'leaf', { engine: 'built-in', audio: voice }), /the built-in engine has none/);
  assert.deepEqual(checkWork(root, { id: 'leaf' }).errors, before);
  const [alone, mixed] = [level(voice), level(mp4)];
  t.diagnostic(`${PITCH} Hz: ${alone.toFixed(1)} dB in the voice alone, ${mixed.toFixed(1)} dB in the video`);
  assert.ok(alone < -60, `the voice alone already has ${alone} dB`);
  assert.ok(mixed > -45 && mixed < -20, `${mixed} dB in the video`);
});
