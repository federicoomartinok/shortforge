// The marks on the contact sheet, and the three questions a marked sheet asks of a blind review.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkWork } from '../cli/lib/check.mjs';
import { markFrame, safeRect, writeSheet } from '../cli/lib/engine.mjs';
import { blindQaProblem, sheetRecord } from '../cli/lib/qa.mjs';
import { swapIn } from '../cli/lib/render.mjs';
import { sheetChecks } from './fixtures/blind-qa.mjs';

const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-sheet-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const VIDEO = 'not a real video, just bytes';
const FRAMES = 3;

/** A video with a marked sheet, drawn by shorts-engine or, with no engine, by the built-in one. */
function setup(engine) {
  const root = temp();
  const item = join(root, 'work', 'demo');
  mkdirSync(join(item, 'out'), { recursive: true });
  writeFileSync(join(item, 'out', 'video.mp4'), VIDEO);
  writeSheet(join(item, 'out', 'sheet.jpg'), Buffer.from('a sheet'), FRAMES);
  writeFileSync(join(item, 'render-plan.json'), JSON.stringify(engine ? { engine } : {}));
  const report = (checks = sheetChecks(item)) => ({
    id: 'demo', video: 'out/video.mp4', videoSha256: sha(VIDEO), verdict: 'pass',
    checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...checks],
  });
  const problem = (checks) => blindQaProblem(report(checks), 'demo', sha(VIDEO), item);
  const found = (checks) => {
    if (checks) writeFileSync(join(item, 'qa-report.json'), JSON.stringify(report(checks)));
    const { errors, notes } = checkWork(root, { env: { SHORTFORGE_HOME: temp() }, id: 'demo' });
    const about = (list) => list.filter((line) => /qa-report|sheet\.json|blind review/.test(line)).join('\n');
    return { errors: about(errors), notes: about(notes) };
  };
  return { root, item, report, problem, found };
}

/** The answers, with a "no" in one frame of one question. */
const offCenter = (item, more = {}) => sheetChecks(item).map((check) => (check.id === 'centered'
  ? { ...check, answer: 'no', frames: ['yes', 'no', 'yes'], evidence: 'Frame 2: more room on the right.', unit: 'render', ...more } : check));

test('a marked sheet asks for the three questions, one answer per frame', () => {
  const { item, problem, found } = setup('shorts-engine');
  assert.equal(problem(), null);
  for (const checks of [
    [],
    sheetChecks(item).slice(1),
    sheetChecks(item).map(({ frames, ...check }) => check),
    sheetChecks(item).map((check) => ({ ...check, frames: check.frames.slice(1) })),
    [...sheetChecks(item), sheetChecks(item)[0]],
  ]) {
    assert.equal(problem(checks), 'incomplete');
    assert.match(found(checks).errors, /lacks one answer per frame of the sheet for .*centered|lacks one answer per frame/);
  }
  assert.deepEqual(found(sheetChecks(item)), { errors: '', notes: '' });
});

test('a "no" stops a video of shorts-engine, whatever the reviewer marked as blocking', () => {
  const { item, problem, found } = setup('shorts-engine');
  assert.equal(problem(offCenter(item)), 'failed');
  // In a frame alone, with the answer left "yes".
  assert.equal(problem(offCenter(item, { answer: 'yes' })), 'failed');
  assert.match(found(offCenter(item)).notes, /answered no to "centered", which this video cannot be approved with: Frame 2/);
  assert.match(found(offCenter(item, { unit: undefined })).errors, /"centered" fails but names no unit/);
});

test('with the built-in engine a "no" is a note, shown by check', () => {
  const { item, problem, found } = setup();
  assert.equal(problem(offCenter(item)), null);
  // Not even a reviewer that marks it blocking makes it stop the video.
  assert.equal(problem(offCenter(item, { blocking: true, unit: undefined })), null);
  const { errors, notes } = found(offCenter(item, { blocking: true, unit: undefined }));
  assert.equal(errors, '');
  assert.match(notes, /answered no to "centered" \(a note with the built-in engine\): Frame 2/);
});

test('a sheet from before its record asks for nothing new, and one that changed asks for a render', () => {
  const { item, problem, found } = setup('shorts-engine');
  writeFileSync(join(item, 'out', 'sheet.jpg'), 'another sheet');
  assert.equal(problem(), 'sheet');
  assert.match(found(sheetChecks(item)).errors, /out\/sheet\.json is not of the out\/sheet\.jpg beside it: run "shortforge render" again/);
  rmSync(join(item, 'out', 'sheet.json'));
  assert.equal(problem([]), null);
  assert.deepEqual(found([]), { errors: '', notes: '' });
});

test('a render cut at any step leaves no sheet that passes for another one', () => {
  const files = ['video.mp4', 'sheet.json', 'sheet.jpg'];
  const render = (dir, text, marked) => {
    mkdirSync(join(dir, 'out'), { recursive: true });
    writeFileSync(join(dir, 'out', 'video.mp4'), `${text} video`);
    if (marked) writeSheet(join(dir, 'out', 'sheet.jpg'), Buffer.from(`${text} sheet`), 1);
    else writeFileSync(join(dir, 'out', 'sheet.jpg'), `${text} sheet`);
  };
  const read = (dir) => files.map((name) => (existsSync(join(dir, 'out', name)) ? readFileSync(join(dir, 'out', name), 'utf8') : null));
  for (const before of [true, false]) {
    for (let moves = 0; moves < 7; moves += 1) {
      for (const killed of [false, true]) {
        const work = temp();
        const stage = temp();
        render(work, 'old', before);
        render(stage, 'new', true);
        const was = read(work);
        let made = 0;
        const rename = (from, to) => {
          // A failed move leaves the rest working; a killed process moves nothing more.
          if (made === moves || (killed && made > moves)) { made += 1; throw new Error('cut'); }
          made += 1;
          renameSync(from, to);
        };
        try {
          swapIn(work, stage, rename);
        } catch { /* what is left in out/ is what is checked */ }
        const what = `${before ? 'marked' : 'unmarked'} before, ${killed ? 'killed' : 'failed'} at move ${moves}`;
        // A move that fails while the process lives puts everything back.
        if (!killed && made > moves) assert.deepEqual(read(work), was, what);
        // However far it got: the new sheet is never without its own record, and
        // a record beside a sheet that is not its own is told apart.
        const [, record, sheet] = read(work);
        if (sheet === 'new sheet') assert.equal(sheetRecord(work).state, 'marked', what);
        if (record?.includes(sha('new sheet')) && sheet !== 'new sheet') assert.equal(sheetRecord(work).state, 'changed', what);
        if (record?.includes(sha('old sheet'))) assert.notEqual(sheet, 'new sheet', what);
      }
    }
  }
});

test('the marks are a center line and a shade over what the platforms cover, and both let the frame through', () => {
  const canvas = createCanvas(360, 640);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 360, 640);
  markFrame(ctx, 0, 0, 360, safeRect({ top: 240, right: 180, bottom: 450, left: 60 }));
  const at = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
  // Outside the safe area: darker, not hidden. Inside it, and away from the line: untouched.
  for (const [x, y] of [[5, 300], [350, 300], [100, 10], [100, 630]]) {
    const [red] = at(x, y);
    assert.ok(red > 150 && red < 215, `${x},${y}: ${red}`);
  }
  for (const [x, y] of [[25, 300], [100, 300], [295, 300]]) assert.deepEqual(at(x, y), [255, 255, 255], `${x},${y}`);
  // The line is at the center of the frame, not of the safe area, from top to bottom, and dashed.
  const column = Array.from({ length: 640 }, (_, y) => at(180, y)[0]);
  const drawn = column.filter((red) => red < 100).length;
  assert.ok(drawn > 250 && drawn < 450, `${drawn} of 640`);
  for (const x of [160, 177, 182]) assert.deepEqual(at(x, 300), [255, 255, 255], `no line at ${x}`);
});
