// Text-to-speech providers. Each one implements:
//   synthesize({ text, language, voice, projectDir }) -> { samples: Float32Array, sampleRate }
// Providers produce audio data only; they never play it.
//
// The only built-in is "silent" (a draft). To plug in your own voice, put a
// module at <project>/tts/<name>.mjs that exports `synthesize`, then run
// "shortforge render <id> --tts <name>". Or skip the hook and give a finished
// recording: "shortforge render <id> --audio <file>". See docs/voice.md.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as silent from './silent.mjs';

export const PROVIDERS = { silent };

export async function loadProvider(name, projectDir) {
  if (Object.hasOwn(PROVIDERS, name)) return PROVIDERS[name];
  const file = /^[a-z0-9][a-z0-9-]*$/.test(name) ? join(projectDir, 'tts', `${name}.mjs`) : null;
  if (!file || !existsSync(file)) {
    throw new Error(`unknown voice "${name}": the built-in one is "silent"; to plug in yours, create tts/${name}.mjs in the project (see docs/voice.md), or use --audio <file>`);
  }
  const provider = await import(pathToFileURL(file).href);
  if (typeof provider.synthesize !== 'function') throw new Error(`tts/${name}.mjs must export synthesize({ text, language, voice })`);
  return provider;
}
