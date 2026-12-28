// Text-to-speech providers. Each one implements:
//   synthesize({ text, language, voice, projectDir }) -> { samples: Float32Array, sampleRate }
// Providers produce audio data only; they never play it.
//
// The only built-in is "silent" (a draft). To plug in your own voice, put a
// module at <project>/tts/<name>.mjs that exports `synthesize`, then run
// "shortforge render <id> --tts <name>". Or skip the hook and give a finished
// recording: "shortforge render <id> --audio <file>". See docs/voice.md.
//
// A module whose sound is not a voice says what it is instead, for example
// "export const standIn = 'tones'": its videos cannot be approved.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { doc } from '../../cli/lib/docs.mjs';
import * as silent from './silent.mjs';

export const PROVIDERS = { silent };

const ownFile = (name, projectDir) => (/^[a-z0-9][a-z0-9-]*$/.test(name) ? join(projectDir, 'tts', `${name}.mjs`) : null);

/** What is wrong with a voice name, or nothing. Reads no module. */
export function unknownVoice(name, projectDir) {
  const file = ownFile(name, projectDir);
  if (Object.hasOwn(PROVIDERS, name) || (file && existsSync(file))) return null;
  return `unknown voice "${name}": the built-in one is "silent"; to plug in yours, create tts/${name}.mjs in the project (see ${doc('voice.md')}), or use --audio <file>`;
}

export async function loadProvider(name, projectDir) {
  if (Object.hasOwn(PROVIDERS, name)) return PROVIDERS[name];
  const unknown = unknownVoice(name, projectDir);
  if (unknown) throw new Error(unknown);
  const file = ownFile(name, projectDir);
  let provider;
  try {
    provider = await import(pathToFileURL(file).href);
  } catch (error) {
    throw new Error(`voice "${name}": its module, tts/${name}.mjs, does not load: ${error.message}`, { cause: error });
  }
  if (typeof provider.synthesize !== 'function') throw new Error(`tts/${name}.mjs must export synthesize({ text, language, voice })`);
  const { standIn } = provider;
  if (standIn !== undefined && !(typeof standIn === 'string' && standIn.trim() && /^[^\p{Cc}]{1,40}$/u.test(standIn))) {
    throw new Error(`tts/${name}.mjs: "standIn" must be a short text that says what it has in place of a voice, such as 'tones'. For a real voice, leave it out`);
  }
  return provider;
}
