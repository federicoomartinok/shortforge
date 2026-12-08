// Warns when a written file looks like it has broken text encoding.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { ALLOW, runIfMain, warn } from './lib.mjs';

const TEXT = /\.(md|json|ya?ml|toml|txt|srt|vtt|ass|mjs|js|ts|html|css)$/i;
// Replacement character, or UTF-8 bytes that were decoded as Windows-1252.
// Built from code points so this file does not flag itself.
const BROKEN = new RegExp('\\uFFFD|\\u00C3[\\u0080-\\u00BF]|\\u00C2[\\u00A0-\\u00BF]|\\u00E2\\u20AC');

export function check({ event, cwd = process.cwd(), paths = [] }) {
  if (event !== 'post-write') return ALLOW;
  const bad = paths.filter((path) => {
    const file = resolve(cwd, path);
    return TEXT.test(file) && existsSync(file) && statSync(file).isFile() && BROKEN.test(readFileSync(file, 'utf8'));
  });
  return bad.length ? warn(`Broken text encoding in: ${bad.join(', ')}. Rewrite the file as UTF-8.`) : ALLOW;
}

await runIfMain(import.meta.url, check);
