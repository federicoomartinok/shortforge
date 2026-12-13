import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS, opening, runCli, runToolEval } from '../cli/lib/eval-tool.mjs';
import { MIN_STOP_RATE, runOfflineEvals, stopRate } from '../cli/lib/eval.mjs';
import { needsFfmpeg } from '../scripts/needs-ffmpeg.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('offline evals: every case as expected, trap stop rate at or above the minimum', needsFfmpeg, () => {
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

test('tool eval judges the artifact, not the exit code', async () => {
  for (const tool of Object.keys(COMMANDS)) {
    const good = await runToolEval(tool, { run: fake((dir) => writeFileSync(join(dir, 'script.json'), demoScript)) });
    assert.deepEqual(good.properties.filter((p) => !p.ok), [], `${tool} ${good.output}`);
    const nothing = await runToolEval(tool, { run: fake(() => {}) });
    assert.equal(nothing.properties[0].ok, false);
  }
});

test('tool eval refuses unknown tools, unsafe model names and a CLI that fails', async () => {
  await assert.rejects(runToolEval('other'), /unknown tool/);
  await assert.rejects(runToolEval('claude', { model: 'x & del' }), /invalid model/);
  await assert.rejects(runToolEval('codex', { run: () => ({ status: 1, stderr: 'no login' }) }), /did not finish.*no login/s);
});

test('a set with no failing cases does not count as a low stop rate', () => {
  assert.equal(stopRate([{ expect: 'pass' }]).rate, 1);
});

test('the opening sentence does not stop at decimals or abbreviations', () => {
  for (const text of ['It is 2.5 times bigger than e.g. the Moon.', 'Dr. Smith vs. the clock.']) {
    assert.equal(opening(text), text.slice(0, -1));
  }
  assert.equal(opening('A day is long. Very long.'), 'A day is long');
});

test('a CLI that hangs is stopped with its children', async () => {
  const result = await runCli('node', ['-e', '"setInterval(Date,1000)"'].map((a) => (process.platform === 'win32' ? a : a.replaceAll('"', ''))), { input: '', timeout: 500, cwd: root });
  assert.match(result.error.message, /timed out/);
});

test('the installed package holds what "eval --tool" copies', () => {
  const { files } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const path of ['channel/', 'work/venus-day/idea.json', 'work/venus-day/research.json', 'work/venus-day/state.json']) {
    assert.ok(files.includes(`examples/demo-channel/${path}`), path);
  }
});

test('eval new --from-lesson points to the lesson without copying it, and fails until its source is filled in', async () => {
  const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { newCaseFromLesson } = await import('../cli/lib/eval.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'sf-lesson-'));
  const lesson = 'Hooks without a number lose to ones with a number.';
  try {
    mkdirSync(join(dir, 'memory'));
    writeFileSync(join(dir, 'memory', 'lessons.md'), `# lessons\n\n- 2026-11-02: ${lesson} Review by: 2027-01-31.\n`);
    const summary = 'Opening lines need a concrete figure.';
    assert.throws(() => newCaseFromLesson(dir, '2', { summary }), /no entry at 2/);
    assert.throws(() => newCaseFromLesson(dir, 'Hooks lose', { summary }), /line number or YYYY-MM-DD/);
    assert.throws(() => newCaseFromLesson(dir, '3'), /needs --summary/);
    const made = newCaseFromLesson(dir, '3', { summary });
    assert.equal(made, 'evals/cases/lesson-opening-lines-need-a-concrete-figure');
    assert.throws(() => newCaseFromLesson(dir, '3', { summary }), /already exists/);
    const text = readFileSync(join(dir, made, 'case.json'), 'utf8');
    // The lesson's own words never reach the committed case.
    assert.ok(!text.includes('Hooks without'), text);
    const spec = JSON.parse(text);
    assert.deepEqual(spec.source, { lesson: 'memory/lessons.md, entry of 2026-11-02, line 3', summary, happened: '', cause: '' });
    assert.equal(spec.knownGap, true);
    // Blocks: happened and cause still empty. Allows: once both say what went wrong.
    let [result] = runOfflineEvals(dir);
    assert.equal(result.ok, false);
    assert.match(result.output, /needs happened, cause/);
    writeFileSync(join(dir, made, 'case.json'), JSON.stringify({ ...spec, source: { ...spec.source, happened: 'Three videos opened on a vague hook.', cause: 'The script skill gave no rule for the first line.' } }));
    [result] = runOfflineEvals(dir);
    assert.deepEqual([result.ok, result.knownGap], [true, true], result.output);
    // By date, with a name.
    assert.equal(newCaseFromLesson(dir, '2026-11-02', { name: 'hook-figure', summary }), 'evals/cases/hook-figure');
    assert.throws(() => newCaseFromLesson(dir, '2026-12-01', { summary }), /no entry at 2026-12-01/);
    assert.throws(() => newCaseFromLesson(dir, '3', { name: 'Bad Name', summary }), /lowercase words/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
