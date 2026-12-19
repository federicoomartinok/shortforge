// FFmpeg 9.1's default AAC coder loops forever on some audio that starts after a
// silence. Encodes such audio with render's own arguments, under a time limit.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RATE, writeWav } from '../engine/audio.mjs';
import { binary } from '../engine/ffmpeg.mjs';
import { AUDIO_ENCODING } from '../engine/index.mjs';

const temp = mkdtempSync(join(tmpdir(), 'sf-aac-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const sine = (t) => 0.75 * Math.sin(2 * Math.PI * 220 * t);
const square = (t) => (Math.sin(2 * Math.PI * 330 * t) < 0 ? -0.5 : 0.5);

for (const [name, silence, wave] of [['a tone after 0.3 s', 14400, sine], ['a square wave after 0.15 s', 7200, square], ['a tone after 1024 samples', 1024, sine]]) {
  test(`render's audio arguments finish on ${name} of silence`, () => {
    const wav = join(temp, `${silence}.wav`);
    const mp4 = join(temp, `${silence}.mp4`);
    // One second of mono, like render's mix: digital silence, then sound at once.
    writeWav(wav, Float32Array.from({ length: RATE }, (_, i) => (i < silence ? 0 : wave((i - silence) / RATE))), RATE);
    const result = spawnSync(binary(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', wav, ...AUDIO_ENCODING, mp4],
      { encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
    assert.equal(result.error?.code, undefined, 'FFmpeg did not finish within 60 seconds');
    assert.equal(result.status, 0, result.stderr);
    // A hung encode leaves only the 48 bytes of the file header.
    assert.ok(statSync(mp4).size > 1000, `${statSync(mp4).size} bytes`);
  });
}
