// A throwaway copy of the demo channel, for the files that render "venus-day".
// Under test/, so "node --test" also loads it: nothing here runs on its own.
import { after } from 'node:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeWav } from '../../engine/audio.mjs';

const example = fileURLToPath(new URL('../../examples/demo-channel', import.meta.url));

export function venusProject(prefix) {
  const project = mkdtempSync(join(tmpdir(), prefix));
  cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  const item = join(project, 'work', 'venus-day');
  after(() => rmSync(project, { recursive: true, force: true }));
  return {
    project,
    item,
    json: (path) => JSON.parse(readFileSync(join(item, path), 'utf8')),
    save: (path, data) => writeFileSync(join(item, path), JSON.stringify(data)),
  };
}

const RATE = 48000;

// When the voice speaks, in seconds, written by hand. Between them it is quiet.
export const SPEECH = [
  [0, 2.2], // s1
  [3.2, 5.3], // s2
  [6.3, 8.4], // s3
  [9.4, 12], // s4
];

// Voiced harmonics with a short closure every 350 ms, as inside real words,
// over faint room noise.
export function record(project, name, speech) {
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

export const starts = (scenes) => scenes.map((_, i) => scenes.slice(0, i).reduce((sum, s) => sum + s.seconds, 0));
