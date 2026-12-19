// Temporary CI measurement, reverted in the next commit.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mix, RATE, writeWav } from './engine/audio.mjs';
import { binary } from './engine/ffmpeg.mjs';

const id = process.argv[2];
const CONFIG = {
  fast: ['-aac_coder', 'fast', '-b:a', '192k'],
  def: ['-b:a', '192k'],
  abr: ['-aac_rc', 'abr', '-b:a', '192k'],
};
const codec = ['-c:a', 'aac', ...CONFIG[id]];
const run = (args, timeout = 60000) => spawnSync(binary(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args],
  { timeout, killSignal: 'SIGKILL', maxBuffer: 1 << 26 });
mkdirSync('build', { recursive: true });
// Three outcomes: ok, hang (killed by the time limit) or error (another exit code).
const outcome = (made) => {
  if (made.error?.code === 'ETIMEDOUT' || made.signal === 'SIGKILL') return { kind: 'HANG' };
  if (made.status === 0) return { kind: 'OK' };
  return { kind: 'ERROR', detail: `code ${made.status}: ${String(made.stderr ?? made.error).split('\n')[0]}` };
};
const decode = (file) => {
  const { stdout } = run(['-i', file, '-f', 'f32le', '-']);
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length));
};

// Worst level change of a 1024 block (dB), blocks under -0.5 dB, and the worst
// low-band RMS error of a 100 ms window.
function measure(wav) {
  const made = run(['-i', wav, ...codec, 'build/out.mp4'], 10000);
  if (outcome(made).kind !== 'OK') return { failed: outcome(made) };
  const x = decode(wav);
  const y = decode('build/out.mp4');
  let worst = 0, low = 0, blocks = 0;
  for (let o = 0; o + 1024 <= x.length; o += 1024) {
    let a = 0, b = 0;
    for (let i = o; i < o + 1024; i += 1) { a += x[i] ** 2; b += (y[i] ?? 0) ** 2; }
    if (Math.sqrt(a / 1024) < 0.05) continue;
    const db = 10 * Math.log10(b / a);
    worst = Math.min(worst, db);
    if (db < -0.5) blocks += 1;
  }
  let state = 0, sum = 0;
  for (let i = 0; i < x.length; i += 1) {
    state += 0.04 * ((y[i] ?? 0) - x[i] - state);
    sum += state ** 2;
    if (i % 4800 === 4799) { low = Math.max(low, Math.sqrt(sum / 4800)); sum = 0; }
  }
  return { worst, low, blocks };
}

function tone(f0, harmonics, peak, n = RATE * 2) {
  const x = new Float32Array(n);
  let max = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / RATE;
    const phase = 2 * Math.PI * f0 * t + (0.02 * f0 / 5) * Math.sin(2 * Math.PI * 5 * t);
    for (let k = 1; k <= harmonics; k += 1) x[i] += Math.sin(k * phase) / k;
    max = Math.max(max, Math.abs(x[i]));
  }
  for (let i = 0; i < n; i += 1) x[i] *= peak / max;
  return x;
}
const f = (r) => (r.failed ? `${r.failed.kind} ${r.failed.detail ?? ''}` : `worst ${r.worst.toFixed(3)} dB, low ${r.low.toFixed(5)}, blocks ${r.blocks}`);

console.log(spawnSync(binary(), ['-version'], { encoding: 'utf8' }).stdout.split('\n')[0]);
console.log(spawnSync(binary(), ['-hide_banner', '-h', 'encoder=aac'], { encoding: 'utf8' }).stdout);

function summary(name, results) {
  const done = results.filter((r) => !r.failed);
  const failed = (kind) => results.filter((r) => r.failed?.kind === kind).length;
  if (!done.length) {
    console.log('TOTAL', id, name, 'signals', results.length, 'ok 0 hung', failed('HANG'), 'errors', failed('ERROR'));
    return;
  }
  console.log('TOTAL', id, name, 'signals', results.length, 'ok', done.length, 'hung', failed('HANG'), 'errors', failed('ERROR'),
    'worst', Math.min(...done.map((r) => r.worst)).toFixed(3), 'low', Math.max(...done.map((r) => r.low)).toFixed(5),
    'under-0.5dB', done.filter((r) => r.blocks).length, 'low>0.01', done.filter((r) => r.low > 0.01).length);
}

// Steady loud tones.
const tones = [];
for (const peak of [0.4, 0.5, 0.6, 0.7, 0.8, 0.84]) {
  for (const harmonics of [1, 3, 12]) {
    for (const f0 of [90, 120, 150, 180, 220, 260, 300]) {
      writeWav('build/in.wav', tone(f0, harmonics, peak), RATE);
      const r = measure('build/in.wav');
      tones.push(r);
      console.log('TONE', id, peak, harmonics, f0, f(r));
    }
  }
}
summary('tones', tones);

// Loud syllables between soft ones, through render's own mix.
const spoken = [];
for (const lufs of [-14, -12]) {
  for (const harmonics of [1, 3, 8]) {
    for (const f0 of [90, 120, 150, 180]) {
      for (const long of [4800, 9600, 14400]) {
        for (const soft of [0.15, 0.3]) {
          const x = tone(f0, harmonics, 1, RATE * 3);
          for (let i = 0; i < x.length; i += 1) x[i] *= i % RATE < long ? 0.9 : soft;
          writeWav('build/voice.wav', x, RATE);
          mix([{ audioFile: 'build/voice.wav', seconds: 3 }], 'build/mix.wav', { lufs });
          const r = measure('build/mix.wav');
          spoken.push(r);
          console.log('SYL', id, lufs, harmonics, f0, long, soft, f(r));
        }
      }
    }
  }
}
summary('syllables', spoken);

// Sound after a silence, three times each.
const cases = [];
const silences = [14400, 1024, 4800, 0, 512, 2048, 9600, 24000, 48000].flatMap((n) => [n, n + 300]);
const kinds = ['tone', 'low1', 'low12', 'noise', 'square', 'clipped'];
for (const n of silences) for (const a of [0.84, 0.75, 0.5, 0.3]) for (const r of [0, 1]) for (const t of kinds) cases.push([n, a, r, t, 0]);
for (const a of [0.84, 0.75, 0.5, 0.3]) for (const r of [0, 1]) for (const t of kinds) cases.push([14400, a, r, t, 9600]);
const base = { low1: tone(180, 1, 1), low12: tone(180, 12, 1) };
let cut = 0, errors = 0, done = 0, tried = 0;
for (const [n, a, r, t, start] of cases) {
  const x = new Float32Array(Math.max(48000, start + n + 4800));
  let seed = 1;
  for (let i = 0; i < x.length; i += 1) {
    if (i >= start && i < start + n) continue;
    const j = i < start ? i : i - start - n;
    const s = Math.sin(2 * Math.PI * 220 * j / RATE);
    const v = t === 'tone' ? s : t === 'noise' ? (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 31 - 1
      : t === 'square' ? Math.sign(s) : t === 'clipped' ? Math.max(-1, Math.min(1, 4 * s)) : base[t][j % 96000];
    x[i] = a * v * (r ? Math.min(1, j / 480) : 1);
  }
  writeWav('build/in.wav', x, RATE);
  for (let k = 0; k < 3; k += 1) {
    const made = run(['-i', 'build/in.wav', ...codec, 'build/out.mp4'], 5000);
    const { kind, detail = '' } = outcome(made);
    if (kind === 'OK') done += 1;
    else {
      if (kind === 'HANG') cut += 1;
      else errors += 1;
      console.log(kind, id, n, a, r, t, start, detail);
    }
  }
  tried += 1;
  if (cut + errors >= 20) break;
}
console.log('HANGS TOTAL', id, 'cases', tried, 'of', cases.length, 'ok', done, 'hung', cut, 'errors', errors);
writeFileSync('build/done', '');
