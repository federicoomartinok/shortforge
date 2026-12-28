// A stand-in for a voice, only for the examples: one tone per word, as long as its
// letters, and when each one sounds. Put your own voice in its place (docs/voice.md).
const RATE = 48000;

// Not a voice: a video made with it is a demonstration, and cannot be approved.
export const standIn = 'tones';

export async function synthesize({ text }) {
  const samples = [];
  const words = [];
  for (const [i, word] of text.split(' ').entries()) {
    const length = Math.round(RATE * (0.12 + word.length * 0.045));
    const pitch = 300 + 170 * (i % 5);
    const start = samples.length / RATE;
    for (let k = 0; k < length; k += 1) {
      const edge = Math.min(1, k / 480, (length - k) / 480);
      samples.push(0.2 * edge * Math.sin(2 * Math.PI * (k / RATE) * (pitch + 500 * (k / RATE))));
    }
    words.push({ word, start, end: samples.length / RATE });
    for (let k = 0; k < RATE * 0.05; k += 1) samples.push(0);
  }
  return { samples: Float32Array.from(samples), sampleRate: RATE, words };
}
