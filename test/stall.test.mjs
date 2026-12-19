// The render's watchdog on FFmpeg, with Node children in its place and short
// limits. Each child is also killed by its own cap, so a missing watchdog fails
// these tests instead of hanging them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ffmpegPipe } from '../engine/ffmpeg.mjs';

const CAP = 10000;
const STOPPED = /stopped making progress.*nothing advanced for 1\.5 s, at (\d+\.\d\d) s of the output.*\nRun the render again/s;

/** ffmpegPipe over a Node child that runs "code". */
function pipe(code, options) {
  const run = {};
  run.encoder = ffmpegPipe([], {
    stallMs: 1500,
    start: (args, spawnOptions) => {
      run.args = args;
      run.child = spawn(process.execPath, ['-e', code], { ...spawnOptions, timeout: CAP, killSignal: 'SIGKILL' });
      return run.child;
    },
    ...options,
  });
  return run;
}

// The same loop as the render's.
async function feed(encoder, frames, draw) {
  for (let frame = 0; frame < frames && encoder.stdin.writable; frame += 1) {
    if (!encoder.write(draw())) await Promise.race([once(encoder.stdin, 'drain'), encoder.done]);
  }
  encoder.stdin.end();
  await encoder.done;
}

const dead = (child) => assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' });

test('frames that advance while the output time does not: stopped', { timeout: CAP * 2 }, async () => {
  const run = pipe(`
    process.stdin.resume()
    let frame = 0
    setInterval(() => console.log('frame=' + (++frame) + '\\nout_time_us=420000'), 50)`, { frames: 100000 });
  await assert.rejects(run.encoder.done, (error) => {
    assert.equal(error.message.match(STOPPED)?.[1], '0.42', error.message);
    return true;
  });
  dead(run.child);
});

test('input that is no longer read: stopped', { timeout: CAP * 2 }, async () => {
  const run = pipe('setInterval(() => {}, 1000)', { frames: 30 });
  const buffer = Buffer.alloc(1024 * 1024);
  await assert.rejects(feed(run.encoder, 30, () => buffer), STOPPED);
  dead(run.child);
});

test('slow drawing before the first encoded frame, longer than the limit, is healthy', { timeout: CAP * 2 }, async () => {
  const run = pipe(`
    let bytes = 0, sent = 0
    process.stdin.on('data', (chunk) => {
      bytes += chunk.length
      const n = Math.floor(bytes / 1048576)
      if (n >= 20 && n > sent) {
        sent = n
        console.log('frame=' + (n - 19) + '\\nout_time_us=' + (n - 19) * 33333)
      }
    })
    process.stdin.on('end', () => process.exit(sent === 30 ? 0 : 1))`, { frames: 30 });
  const buffer = Buffer.alloc(1024 * 1024);
  const wait = new Int32Array(new SharedArrayBuffer(4));
  // 20 frames at 120 ms pass before the first one is reported.
  await feed(run.encoder, 30, () => {
    Atomics.wait(wait, 0, 0, 120);
    return buffer;
  });
});

test('an output time that grows slowly is healthy for several times the limit', { timeout: CAP * 2 }, async () => {
  const run = pipe(`
    console.log('out_time_us=N/A')
    let n = 0
    const id = setInterval(() => {
      console.log('frame=1\\nout_time_us=' + (++n))
      if (n === 25) clearInterval(id)
    }, 200)`, { frames: 100 });
  run.encoder.stdin.end();
  await run.encoder.done;
});

test('the first frame, the last frame and the end of the input each give a new limit', { timeout: CAP * 2 }, async () => {
  const run = pipe(`
    process.stdin.resume()
    setTimeout(() => console.log('frame=1'), 900)
    setTimeout(() => console.log('frame=3'), 1800)
    setTimeout(() => {}, 3500)`, { frames: 3 });
  setTimeout(() => run.encoder.stdin.end(), 2700);
  await run.encoder.done;
});

test('without a frame count nothing is watched or added to the arguments', { timeout: CAP * 2 }, async () => {
  const run = pipe('setTimeout(() => {}, 600)', { stallMs: 100 });
  run.encoder.stdin.end();
  await run.encoder.done;
  assert.deepEqual(run.args, ['-hide_banner', '-loglevel', 'error']);
});
