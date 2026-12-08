// Offline evals: recorded artifacts with the outcome the checks must reach.
// No model and no network, so they run free in CI.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkWork } from './check.mjs';

export function runOfflineEvals(root) {
  const casesDir = join(root, 'evals', 'cases');
  if (!existsSync(casesDir)) throw new Error('no evals/cases/ folder here');
  return readdirSync(casesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const dir = join(casesDir, e.name);
    const spec = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8'));
    const { items, errors } = checkWork(spec.project ? resolve(dir, spec.project) : dir);
    const output = errors.join('\n');
    // An empty run must never count as a pass, and a rejection must be for the
    // expected reason.
    const ok = items > 0 && (spec.expect === 'pass'
      ? errors.length === 0
      : errors.length > 0 && new RegExp(spec.errorMatches).test(output));
    return { name: e.name, expect: spec.expect, ok, output };
  });
}
