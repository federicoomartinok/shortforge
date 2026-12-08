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

export async function synthesize({ text, language = 'en', voice, projectDir }) {
  if (!/^en\b/i.test(language)) {
    throw new Error(`the kokoro provider supports English only, not "${language}"`);
  }
  loading ??= library(projectDir).then(({ KokoroTTS }) => KokoroTTS.from_pretrained(MODEL, { dtype: 'q8', device: 'cpu' }));
  const model = await loading;
  const audio = await model.generate(text, { voice: voice || DEFAULT_VOICE });
  return { samples: audio.audio, sampleRate: audio.sampling_rate };
}
