// FFmpeg 9.1's default AAC coder at a constant bitrate, and twoloop, loop forever on some audio that
// starts after a silence. Encodes such audio with render's own arguments, under a
// time limit.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RATE, writeWav } from '../engine/audio.mjs';
import { binary } from '../engine/ffmpeg.mjs';
import { audioEncoding } from '../engine/index.mjs';

const temp = mkdtempSync(join(tmpdir(), 'sf-aac-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const sine = (t) => 0.75 * Math.sin(2 * Math.PI * 220 * t);

// On FFmpeg 9.1, the first hangs the default coder, the second the twoloop coder
// and the third both.
for (const [name, silence] of [['0.3 s', 14400], ['1024 samples', 1024], ['0.4 s', 19200]]) {
  test(`render's audio arguments finish on a tone after ${name} of silence`, () => {
    const wav = join(temp, `${silence}.wav`);
    const mp4 = join(temp, `${silence}.mp4`);
    // One second of mono, like render's mix: digital silence, then sound at once.
    writeWav(wav, Float32Array.from({ length: RATE }, (_, i) => (i < silence ? 0 : sine((i - silence) / RATE))), RATE);
    const result = spawnSync(binary(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', wav, ...audioEncoding(), mp4],
      { encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
    assert.equal(result.error?.code, undefined, 'FFmpeg did not finish within 60 seconds');
    assert.equal(result.status, 0, result.stderr);
    // A hung encode leaves only the 48 bytes of the file header.
    assert.ok(statSync(mp4).size > 1000, `${statSync(mp4).size} bytes`);
  });
}
