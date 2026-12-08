// Text-to-speech providers. Each one implements:
//   synthesize({ text, language, voice }) -> { samples: Float32Array, sampleRate }
// Providers produce audio data only; they never play it.
import * as kokoro from './kokoro.mjs';
import * as silent from './silent.mjs';

export const PROVIDERS = { silent, kokoro };

export function getProvider(name) {
  if (!Object.hasOwn(PROVIDERS, name)) {
    throw new Error(`unknown TTS provider "${name}" (known: ${Object.keys(PROVIDERS).join(', ')})`);
  }
  return PROVIDERS[name];
}
