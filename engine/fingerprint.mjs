// Ties a render to what it was made from. The engine records this hash, and
// `check` recomputes it from the current files.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

// Key order and formatting in the JSON files must not matter.
const canonical = (value) => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
};

export function fingerprint(plan, script, projectDir) {
  const words = script.scenes.map(({ id, narration, onScreen, note, label }) => ({ id, narration, onScreen: onScreen ?? '', ...(note ? { note } : {}), ...(label ? { label } : {}) }));
  const images = plan.scenes.flatMap((s) => s.layers.filter((l) => l.type === 'image').map((l) => {
    const file = resolve(projectDir, l.asset);
    return existsSync(file) && statSync(file).isFile() ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
  }));
  return createHash('sha256')
    .update(JSON.stringify(canonical({ language: script.language, words, plan, images })))
    .digest('hex');
}
