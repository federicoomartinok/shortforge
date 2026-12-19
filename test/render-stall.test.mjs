// The watchdog inside a render, with FFmpeg for the sound: a stopped encoder
// leaves no new mp4, and a real one reports progress that keeps it alive.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RATE, writeWav } from '../engine/audio.mjs';
import { binary, ffmpegPipe } from '../engine/ffmpeg.mjs';
import { AUDIO_ENCODING, render } from '../engine/index.mjs';

const temp = mkdtempSync(join(tmpdir(), 'sf-stall-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const CAP = 30000;

// Stopped after it took every frame, or while the frames were being written.
for (const [name, read] of [
  ['a render whose encoder stops leaves no new mp4 and keeps the previous one', 'process.stdin.resume()'],
  ['an encoder that stops reading mid-render leaves no new mp4 either', ''],
]) test(name, { timeout: CAP * 2 }, async () => {
  const workDir = join(temp, read ? 'item' : 'unread');
  mkdirSync(join(workDir, 'out'), { recursive: true });
  const previous = join(workDir, 'out', 'video.mp4');
  writeFileSync(previous, 'the previous render');
  const plan = {
    id: 'stall', width: 1080, height: 1920, fps: 30, voice: { provider: 'silent' },
    scenes: [{ scene: 's1', seconds: 1, layers: [{ type: 'background' }] }],
  };
  let child;
  let partial;
  // Writes the start of a file where FFmpeg would, then stops advancing.
  const start = (args, options) => {
    partial = args.at(-1);
    const code = `
      require('node:fs').writeFileSync(process.argv[1], 'half a video')
      ${read}
      setInterval(() => console.log('frame=1\\nout_time_us=0'), 50)`;
    child = spawn(process.execPath, ['-e', code, partial], { ...options, timeout: CAP, killSignal: 'SIGKILL' });
    return child;
  };

  await assert.rejects(render(plan, {
    script: { scenes: [{ id: 's1', narration: 'One line.' }] },
    safeArea: { top: 220, right: 180, bottom: 400, left: 60 },
    projectDir: workDir,
    workDir,
    encoder: { stallMs: 2000, start },
  }), /stopped making progress/);

  assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' });
  assert.equal(existsSync(partial), false);
  assert.deepEqual(readdirSync(join(workDir, 'out')), ['video.mp4']);
  assert.equal(readFileSync(previous, 'utf8'), 'the previous render');
});

test('the progress of a real FFmpeg keeps a slow encode alive past the limit', { timeout: CAP * 2 }, async () => {
  const [frames, stallMs] = [150, 3000];
  const wav = join(temp, 'tone.wav');
  const mp4 = join(temp, 'slow.mp4');
  writeWav(wav, Float32Array.from({ length: RATE * 5 }, (_, i) => 0.5 * Math.sin(i / 35)), RATE);
  const encoder = ffmpegPipe([
    '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1080x1920', '-r', '30', '-i', 'pipe:0', '-i', wav,
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', ...AUDIO_ENCODING, mp4,
  ], { frames, stallMs, start: (args, options) => spawn(binary(), args, { ...options, timeout: CAP, killSignal: 'SIGKILL' }) });
  const frame = Buffer.alloc(1080 * 1920 * 4);
  const wait = new Int32Array(new SharedArrayBuffer(4));
  // At least 12 s of writing, four times the limit.
  for (let i = 0; i < frames && encoder.stdin.writable; i += 1) {
    Atomics.wait(wait, 0, 0, 80);
    if (!encoder.write(frame)) await Promise.race([once(encoder.stdin, 'drain'), encoder.done]);
  }
  encoder.stdin.end();
  await encoder.done;
  assert.ok(statSync(mp4).size > 1000, `${statSync(mp4).size} bytes`);
});
