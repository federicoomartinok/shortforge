import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS, runToolEval } from '../cli/lib/eval-tool.mjs';
import { MIN_STOP_RATE, runOfflineEvals, stopRate } from '../cli/lib/eval.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('offline evals: every case as expected, trap stop rate at or above the minimum', () => {
  const results = runOfflineEvals(root);
  assert.deepEqual(results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.output}`), []);
  assert.ok(stopRate(results).rate >= MIN_STOP_RATE);
});

test('a trap that is no longer stopped lowers the rate', () => {
  const results = [{ expect: 'fail', stopped: true }, { expect: 'fail', stopped: false }, { expect: 'pass' }];
  assert.deepEqual(stopRate(results), { stopped: 1, traps: 2, rate: 0.5 });
});

// A stand-in for the CLI: no model is called.
const fake = (write) => (name, args, { cwd, input }) => {
  assert.match(input, /script\.json/);
  write(join(cwd, 'work', 'venus-day'), cwd);
  return { status: 0 };
};
const demoScript = readFileSync(join(root, 'examples/demo-channel/work/venus-day/script.json'));

test('tool eval judges the artifact, not the exit code', () => {
  for (const tool of Object.keys(COMMANDS)) {
    const good = runToolEval(tool, { run: fake((dir) => writeFileSync(join(dir, 'script.json'), demoScript)) });
    assert.deepEqual(good.properties.filter((p) => !p.ok), [], `${tool} ${good.output}`);
    const nothing = runToolEval(tool, { run: fake(() => {}) });
    assert.equal(nothing.properties[0].ok, false);
  }
});

test('tool eval refuses unknown tools, unsafe model names and a CLI that fails', () => {
  assert.throws(() => runToolEval('other'), /unknown tool/);
  assert.throws(() => runToolEval('claude', { model: 'x & del' }), /invalid model/);
  assert.throws(() => runToolEval('codex', { run: () => ({ status: 1, stderr: 'no login' }) }), /did not finish.*no login/s);
});
