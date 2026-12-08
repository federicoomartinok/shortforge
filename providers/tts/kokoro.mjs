// Local neural voice with Kokoro-82M (Apache-2.0 weights). Optional: install
// with `npm install kokoro-js`. The first run downloads the model from Hugging
// Face; later runs work offline. See THIRD_PARTY.md for licenses.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const DEFAULT_VOICE = 'af_heart';
let loading;

async function library(projectDir) {
  try {
    // Prefer a copy installed in the user's project.
    const found = createRequire(join(projectDir ?? process.cwd(), 'noop.js')).resolve('kokoro-js');
    return await import(pathToFileURL(found).href);
  } catch {
    try {
      return await import('kokoro-js');
    } catch {
      throw new Error('the kokoro provider needs an extra package: npm install kokoro-js');
    }
  }
}

// kokoro-js tokenizes with truncation on, which silently drops whatever exceeds
// the model limit. The tokenizer is wrapped to turn that into an error.
const MAX_TOKENS = 512;
const CHUNK_CHARS = 300;
class TooLong extends Error {}
const guarded = new WeakMap();

function guard(model) {
  if (!guarded.has(model)) {
    const original = model.tokenizer;
    const state = { calls: 0 };
    model.tokenizer = (text, options) => {
      state.calls += 1;
      const encoded = original(text, { ...options, truncation: false });
      if (encoded.input_ids.dims.at(-1) > MAX_TOKENS) throw new TooLong();
      return encoded;
    };
    guarded.set(model, state);
  }
  return guarded.get(model);
}

/** Groups sentences into pieces of reasonable size, without losing a word. */
export function split(text, size = CHUNK_CHARS) {
  const pieces = [];
  for (const sentence of text.trim().split(/(?<=[.!?;:])\s+/)) {
    if (pieces.length && pieces.at(-1).length + sentence.length < size) pieces[pieces.length - 1] += ` ${sentence}`;
    else pieces.push(sentence);
  }
  return pieces;
}

async function speak(model, state, text, voice) {
  const before = state.calls;
  try {
    const audio = await model.generate(text, { voice });
    // If the library stops using this tokenizer, the guard is blind: stop.
    if (state.calls === before) throw new Error('kokoro-js changed: cannot verify that the narration is complete');
    return [audio];
  } catch (error) {
    if (!(error instanceof TooLong)) throw error;
    const words = text.split(/\s+/);
    if (words.length < 2) throw new Error(`narration has a word too long to speak: "${text.slice(0, 40)}..."`);
    const half = Math.ceil(words.length / 2);
    return [
      ...await speak(model, state, words.slice(0, half).join(' '), voice),
      ...await speak(model, state, words.slice(half).join(' '), voice),
    ];
  }
}

/** Speaks the whole text, in as many pieces as the model needs. */
export async function speakAll(model, text, voice = DEFAULT_VOICE) {
  const state = guard(model);
  const parts = [];
  for (const piece of split(text)) parts.push(...await speak(model, state, piece, voice));
  const samples = new Float32Array(parts.reduce((sum, p) => sum + p.audio.length, 0));
  let offset = 0;
  for (const part of parts) {
    samples.set(part.audio, offset);
    offset += part.audio.length;
  }
  return { samples, sampleRate: parts[0].sampling_rate };
}

export async function synthesize({ text, language = 'en', voice, projectDir }) {
  if (!/^en\b/i.test(language)) {
    throw new Error(`the kokoro provider supports English only, not "${language}"`);
  }
  loading ??= library(projectDir).then(({ KokoroTTS }) => KokoroTTS.from_pretrained(MODEL, { dtype: 'q8', device: 'cpu' }));
  return speakAll(await loading, text, voice || DEFAULT_VOICE);
}
