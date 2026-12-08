// The blind reviewer may read only work/<id>/qa-input/ (plus its own skill and
// report schema). Enforced where the tool says which subagent is calling.
import { resolve } from 'node:path';
import { ALLOW, block, runIfMain } from './lib.mjs';

const ALLOWED = [
  /\/work\/[^/]+\/qa-input(\/|$)/,
  /\/\.(agents|claude)\/skills\/blind-qa\//,
  /\/schemas\/qa-report\.schema\.json$/,
];

export function check({ event, agent, cwd = process.cwd(), paths = [], pattern = '' }) {
  if (event !== 'pre-read' || agent !== 'blind-qa') return ALLOW;
  const outside = (path) => {
    const full = resolve(cwd, path).replaceAll('\\', '/');
    return !ALLOWED.some((re) => re.test(full));
  };
  // A pattern can leave the folder on its own: through "..", through braces that
  // hold paths, or by being absolute (then its fixed part must be allowed).
  const glob = pattern.replaceAll('\\', '/');
  // Braces may only list plain names, as in "*.{png,jpg}": anything else could
  // build ".." or a path once expanded. The same goes for a "[.]" class.
  const plain = glob.replace(/\{[\w*-]+(,[\w*-]+)*\}/g, '');
  const escapes = glob.includes('..')
    || /[{}]|\[[^\]]*\.[^\]]*\]/.test(plain)
    || (/^([A-Za-z]:|\/)/.test(glob) && outside(glob.split(/[*?[{]/)[0]));
  if (!paths.length || paths.some(outside) || escapes) {
    return block('Blind review: read only work/<id>/qa-input/. Reading anything else would unblind you.');
  }
  return ALLOW;
}

await runIfMain(import.meta.url, check);
