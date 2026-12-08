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
  const outside = !paths.length || paths.some((path) => {
    const full = resolve(cwd, path).replaceAll('\\', '/');
    return !ALLOWED.some((re) => re.test(full));
  });
  if (outside || /(^|[\\/])\.\.([\\/]|$)|^([A-Za-z]:|[\\/])/.test(pattern)) {
    return block('Blind review: read only work/<id>/qa-input/. Reading anything else would unblind you.');
  }
  return ALLOW;
}

await runIfMain(import.meta.url, check);
