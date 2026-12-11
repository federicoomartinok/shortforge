// The blind reviewer may read only work/<id>/qa-input/ (plus its own skill and
// report schema). Enforced where the tool says which subagent is calling.
import { resolve } from 'node:path';
import { ALLOW, block, runIfMain } from './lib.mjs';

const ALLOWED = [
  /\/work\/[^/]+\/qa-input(\/|$)/,
  /\/\.(agents|claude)\/skills\/blind-qa\//,
  /\/schemas\/qa-report\.schema\.json$/,
];

// Every pattern the braces stand for, or null when they are unbalanced, hold a "/" or stand for too many to judge.
function expand(pattern) {
  const group = pattern.match(/\{([^{}/]*)\}/);
  if (!group) return /[{}]/.test(pattern) ? null : [pattern];
  const results = [];
  for (const option of group[1].split(',')) {
    const next = expand(pattern.slice(0, group.index) + option + pattern.slice(group.index + group[0].length));
    if (!next || results.push(...next) > 64) return null;
  }
  return results;
}

export function check({ event, agent, cwd = process.cwd(), paths = [], pattern = '' }) {
  if (event !== 'pre-read' || !['blind-qa', 'pre-qa'].includes(agent)) return ALLOW;
  const outside = (path) => {
    const full = resolve(cwd, path).replaceAll('\\', '/');
    return !ALLOWED.some((re) => re.test(full));
  };
  // A pattern can leave the folder on its own: through "..", a hidden-segment
  // wildcard (".*", ".?", ".[x]"), a "[.]" class, or by being absolute (then its
  // fixed part must be allowed). Braces are expanded so each result is judged.
  const escapes = (expand(pattern.replaceAll('\\', '/')) ?? [null]).some((glob) => glob === null
    || glob.includes('..')
    || /\[[^\]]*\.[^\]]*\]/.test(glob)
    || glob.split('/').some((part) => part.startsWith('.') && /[*?[(]/.test(part))
    || (/^([A-Za-z]:|\/)/.test(glob) && outside(glob.split(/[*?[]/)[0])));
  if (!paths.length || paths.some(outside) || escapes) {
    return block('Blind review: read only work/<id>/qa-input/. Reading anything else would unblind you.');
  }
  return ALLOW;
}

await runIfMain(import.meta.url, check);
