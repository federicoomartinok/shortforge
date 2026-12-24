import { writeWav } from '../../cli/lib/engine.mjs';

// A tone that never repeats itself, one per word and as long as its letters, with
// a second of silence between scenes: the engine looks for pauses, not words.
export function recording(file, scenes) {
  const rate = 48000;
  const samples = [];
  const silence = (seconds) => { for (let i = 0; i < seconds * rate; i += 1) samples.push(0); };
  let words = 0;
  let seed = 7;
  silence(0.3);
  for (const { narration } of scenes) {
    for (const word of narration.split(' ')) {
      const length = Math.round(word.length * 0.08 * rate);
      const pitch = 300 + 170 * ((words += 1) % 5);
      for (let i = 0; i < length; i += 1) {
        seed = (seed * 16807) % 2147483647;
        const t = i / rate;
        const edge = Math.min(1, i / 480, (length - i) / 480);
        samples.push(edge * (0.25 * Math.sin(2 * Math.PI * t * (pitch + 500 * t)) + 0.02 * (seed / 2147483647 - 0.5)));
      }
      silence(0.04);
    }
    silence(1.1);
  }
  writeWav(file, Float32Array.from(samples), rate);
}
