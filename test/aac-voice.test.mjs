// A loud low voice must come out of the encoder at the level it went in: FFmpeg's
// "fast" AAC coder dips it by several dB for 1024 samples at a time.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RATE, writeWav } from '../engine/audio.mjs';
import { binary } from '../engine/ffmpeg.mjs';
import { audioEncoding } from '../engine/index.mjs';

const temp = mkdtempSync(join(tmpdir(), 'sf-voice-'));
after(() => rmSync(temp, { recursive: true, force: true }));

// Measured in CI on FFmpeg 8.0.1 and 9.1: the arguments of render lose at most
// 0.3 dB on any block of such tones, "fast" loses 3.5 dB or more on these.
const MAX_DIP_DB = 1;
const BLOCK = 1024;

const ffmpeg = (...args) => {
  const result = spawnSync(binary(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args],
    { timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 1 << 24 });
  assert.equal(result.status, 0, String(result.stderr ?? result.error));
  return result.stdout;
};
const samples = (file) => {
  const bytes = ffmpeg('-i', file, '-f', 'f32le', '-');
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
};

// Two seconds of a held low vowel, with a slight vibrato.
for (const pitch of [120, 180]) {
  test(`render's audio arguments keep the level of a loud ${pitch} Hz voice`, () => {
    const wav = join(temp, `${pitch}.wav`);
    const mp4 = join(temp, `${pitch}.mp4`);
    writeWav(wav, Float32Array.from({ length: RATE * 2 }, (_, i) => {
      const t = i / RATE;
      return 0.8 * Math.sin(2 * Math.PI * pitch * t + (0.02 * pitch / 5) * Math.sin(2 * Math.PI * 5 * t));
    }), RATE);
    ffmpeg('-i', wav, ...audioEncoding(), mp4);
    const before = samples(wav);
    const after = samples(mp4);
    assert.ok(after.length >= before.length, `${after.length} of ${before.length} samples`);
    let worst = 0;
    for (let start = 0; start + BLOCK <= before.length; start += BLOCK) {
      const energy = (x) => x.subarray(start, start + BLOCK).reduce((sum, v) => sum + v * v, 0);
      worst = Math.min(worst, 10 * Math.log10(energy(after) / energy(before)));
    }
    assert.ok(worst > -MAX_DIP_DB, `a block came out ${(-worst).toFixed(2)} dB quieter`);
  });
}
