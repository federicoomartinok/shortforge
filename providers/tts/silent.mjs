// Silence with a duration estimated from the word count. Needs nothing, so it is
// the default and what CI uses. A video made with it is a draft: `check` does
// not allow approving it.
const WORDS_PER_SECOND = 2.5;
const SAMPLE_RATE = 24000;

export const duration = (text) => Math.max(1.2, text.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND);

export async function synthesize({ text }) {
  return { samples: new Float32Array(Math.round(duration(text) * SAMPLE_RATE)), sampleRate: SAMPLE_RATE };
}
