// The marks on the contact sheet, and the three questions a marked sheet asks of a blind review.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkWork } from '../cli/lib/check.mjs';
import { axisOf } from '../cli/lib/composition.mjs';
import { markFrame, safeRect, SHEET, writeSheet } from '../cli/lib/engine.mjs';
import { blindQaProblem, sheetLines, sheetPages, sheetRecord } from '../cli/lib/qa.mjs';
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

test('"not-applicable" in every frame does not answer for a video whose script has texts', () => {
  const { item, problem, found } = setup('shorts-engine');
  const none = sheetChecks(item, 'not-applicable');
  // With no script there is nothing to tell that a frame has a text.
  assert.equal(problem(none), null);
  writeFileSync(join(item, 'script.json'), JSON.stringify({ scenes: [{ narration: 'A caption.' }] }));
  for (const id of ['centered', 'edges', 'one-large-text']) {
    const checks = sheetChecks(item).map((check) => (check.id === id ? none.find((n) => n.id === id) : check));
    assert.equal(problem(checks), 'incomplete', id);
    assert.match(found(checks).errors, new RegExp(`for ${id}, "not-applicable" being only for a frame with no text`));
  }
  // A frame with no text among others that have it.
  const some = sheetChecks(item).map((check) => ({ ...check, frames: ['yes', 'not-applicable', 'yes'] }));
  assert.equal(problem(some), null);
});

test('a "no" stops a video of shorts-engine, whatever the reviewer marked as blocking', () => {
  const { item, problem, found } = setup('shorts-engine');
  assert.equal(problem(offCenter(item)), 'failed');
  // In a frame alone, with the answer left "yes".
  assert.equal(problem(offCenter(item, { answer: 'yes' })), 'failed');
  assert.match(found(offCenter(item)).notes, /^[^\n]*blind review: texts off center in frame 2$/);
  assert.match(found(offCenter(item, { unit: undefined })).errors, /"centered" fails but names no unit/);
});

test('with the built-in engine a "no" is a note, shown by check', () => {
  const { item, problem, found } = setup();
  assert.equal(problem(offCenter(item)), null);
  // Not even a reviewer that marks it blocking makes it stop the video.
  assert.equal(problem(offCenter(item, { blocking: true, unit: undefined })), null);
  const { errors, notes } = found(offCenter(item, { blocking: true, unit: undefined }));
  assert.equal(errors, '');
  assert.match(notes, /blind review: texts off center in frame 2 \(a note: it does not stop a video of the built-in engine\)$/);
});

test('a question answered no is one line, with its frames in ranges', () => {
  const frames = Array.from({ length: 12 }, (_, i) => ([2, 3, 8, 10, 11, 12].includes(i + 1) ? 'no' : 'yes'));
  assert.deepEqual(sheetLines({ blocks: true, no: [{ id: 'one-large-text', frames }, { id: 'edges' }] }), [
    'blind review: two large texts at once in frames 2-3, 8, 10-12',
    'blind review: text on the edge of a picture',
  ]);
});

test('a sheet from before its record asks for nothing new, and one that changed asks for a render', () => {
  const { item, problem, found } = setup('shorts-engine');
  writeFileSync(join(item, 'out', 'sheet.jpg'), 'another sheet');
  assert.equal(problem(), 'sheet');
  assert.match(found(sheetChecks(item)).errors, /out\/sheet\.json is not of the out\/sheet\.jpg beside it: run "shortforge render" again/);
  rmSync(join(item, 'out', 'sheet.json'));
  assert.equal(problem([]), null);
  // Not stopped, but said, with what to do.
  const { errors, notes } = found([]);
  assert.equal(errors, '');
  assert.match(notes, /^work\/demo: no out\/sheet\.json, so the blind review is not asked whether the texts are centered: run "shortforge render demo" and the blind QA again/);
});

test('a video already approved or on a network is never stopped by its sheet, nor told about it', () => {
  const at = '2026-01-01T10:00:00.000Z';
  const approval = { id: 'demo', approvedBy: 'test', approvedAt: at, video: 'out/video.mp4', videoSha1: 'a'.repeat(40), videoSha256: sha(VIDEO), platforms: ['youtube'] };
  const publication = { id: 'demo', results: [{ platform: 'youtube', status: 'published', at, videoSha256: sha(VIDEO) }] };
  const breaks = {
    'sheet.jpg deleted': (out) => rmSync(join(out, 'sheet.jpg')),
    'another sheet.jpg': (out) => writeFileSync(join(out, 'sheet.jpg'), 'another sheet'),
    'no record': (out) => rmSync(join(out, 'sheet.json')),
  };
  for (const [name, record] of [['approval.json', approval], ['publication.json', publication]]) {
    for (const [what, damage] of Object.entries(breaks)) {
      const { item, problem, found } = setup('shorts-engine');
      writeFileSync(join(item, name), JSON.stringify(record));
      damage(join(item, 'out'));
      assert.equal(problem([]), null, `${name}, ${what}`);
      const { errors, notes } = found([]);
      assert.doesNotMatch(`${errors}\n${notes}`, /sheet\.json/, `${name}, ${what}`);
    }
  }
  // Of an earlier video: this one is still to be approved.
  const { item, problem, found } = setup('shorts-engine');
  writeFileSync(join(item, 'approval.json'), JSON.stringify({ ...approval, videoSha256: sha('an earlier video') }));
  rmSync(join(item, 'out', 'sheet.jpg'));
  assert.equal(problem([]), 'sheet');
  assert.match(found([]).errors, /out\/sheet\.json is not of the out\/sheet\.jpg/);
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

test('the reviewer gets the sheet a row to a page, small enough not to be scaled down, with every frame once', async () => {
  const { width, height, gap, label, columns } = SHEET;
  // Ten frames, each with its own red, and a label under it: two full rows and two frames.
  const sheet = createCanvas(columns * (width + gap) + gap, 3 * (height + label + gap) + gap);
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#777777';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  const red = (i) => 20 * i + 10;
  const x = (i) => gap + (i % columns) * (width + gap);
  for (let i = 0; i < 10; i += 1) {
    const y = gap + Math.floor(i / columns) * (height + label + gap);
    ctx.fillStyle = `rgb(${red(i)},0,0)`;
    ctx.fillRect(x(i), y, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 24px "ShortForge Inter"';
    ctx.textBaseline = 'top';
    ctx.fillText(`${i + 1} · 0.0s`, x(i), y + height + 8);
  }
  const dir = temp();
  writeFileSync(join(dir, 'sheet.jpg'), sheet.toBuffer('image/jpeg', 88));
  const pages = sheetPages(join(dir, 'sheet.jpg'), dir);
  assert.deepEqual(pages, [
    { file: 'sheet-01.jpg', frames: [1, 2, 3, 4] },
    { file: 'sheet-02.jpg', frames: [5, 6, 7, 8] },
    { file: 'sheet-03.jpg', frames: [9, 10] },
  ]);
  for (const { file, frames } of pages) {
    const image = await loadImage(readFileSync(join(dir, file)));
    // What the least of the models takes as it is: 1568 px a side and 1568 tokens of 28 x 28 px.
    assert.ok(Math.max(image.width, image.height) <= 1568, file);
    assert.ok(Math.ceil(image.width / 28) * Math.ceil(image.height / 28) <= 1568, file);
    const page = createCanvas(image.width, image.height).getContext('2d');
    page.drawImage(image, 0, 0);
    // Each frame whole and at its size: its first and last lines are its own.
    for (const n of frames) {
      for (const y of [gap + 4, gap + height - 4]) {
        assert.ok(Math.abs(page.getImageData(x(n - 1) + 100, y, 1, 1).data[0] - red(n - 1)) <= 3, `frame ${n} in ${file}`);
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

test('with what the apps cover far to one side, the line goes where "check" wants the texts', () => {
  const margins = { top: 240, right: 480, bottom: 450, left: 60 };
  const wanted = axisOf({ width: 1080 }, { left: margins.left, right: 1080 - margins.right }).x;
  assert.equal(wanted, 330);
  const canvas = createCanvas(360, 640);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 360, 640);
  markFrame(ctx, 0, 0, 360, safeRect(margins));
  const red = (x, y) => ctx.getImageData(x, y, 1, 1).data[0];
  const dashes = (x) => Array.from({ length: 640 }, (_, y) => red(x, y)).filter((v) => v < 100).length;
  assert.ok(dashes(wanted / 3) > 250, `${dashes(wanted / 3)} of 640`);
  assert.equal(dashes(180), 0, 'none at the center of the frame');
});

// What shorts-engine reports of one scene, written as a render leaves it, with no video to draw.
function composed(item, texts, more = {}) {
  const whole = texts.map((t) => ({
    block: t.kind, text: t.id, start: 0, end: 60, still: 0, size: 90, lines: 1, outline: 6, ...t,
    box: { x: 340, y: t.y, width: 400, height: 100, ...(t.x === undefined ? {} : { x: t.x }) },
  })).map(({ x, y, ...t }) => t);
  writeFileSync(join(item, 'out', 'composition.json'), JSON.stringify({
    version: 1, id: 'demo', engine: 'shorts-engine', engineVersion: '0.3.0', videoSha256: sha(VIDEO),
    frame: { width: 1080, height: 1920, fps: 30, frames: 60 }, safeArea: { left: 60, top: 250, right: 900, bottom: 1480 },
    colors: { text: '#ffffff', highlight: '#ffff00', outline: '#000000' }, warnings: [],
    measured: { texts: whole.map((t) => ({ scene: 's1', id: t.id, kind: t.kind, text: t.text, frame: t.start, status: 'match', declared: t.box, measured: t.box })) },
    scenes: [{ id: 's1', start: 0, end: 60, pictures: [], texts: whole }], ...more,
  }));
}

const CARD = [{ id: 'card', kind: 'card', y: 500 }, { id: 'caption-0', kind: 'caption', y: 1200 }];
// The number counts for the last 0.4 s of a caption: less than "check" refuses.
const COUNT = [
  { id: 'number-0', kind: 'number', y: 500, start: 18, end: 30 }, { id: 'number', kind: 'number', y: 500, start: 30 },
  { id: 'caption-0', kind: 'caption', y: 1200, end: 30 },
];
const no = (item, id) => sheetChecks(item).map((check) => (check.id === id ? { ...check, answer: 'no', frames: ['yes', 'no', 'yes'], unit: 'text' } : check));

test('two large texts at once is a note on a composition that was measured and is right', () => {
  for (const texts of [CARD, COUNT]) {
    const { item, problem, found } = setup('shorts-engine');
    composed(item, texts);
    assert.equal(problem(no(item, 'one-large-text')), null);
    const { errors, notes } = found(no(item, 'one-large-text').map(({ unit, ...check }) => check));
    assert.equal(errors, '');
    assert.match(notes, /blind review: two large texts at once in frame 2 \(a note: check measured the composition of this video and found no error\)$/);
    // The other two questions stop it all the same.
    for (const id of ['centered', 'edges']) assert.equal(problem(no(item, id)), 'failed', id);
  }
});

test('two large texts at once still stops a video whose composition does not vouch for it', () => {
  const { item, problem, found } = setup('shorts-engine');
  for (const [name, write] of [
    ['no file', () => {}],
    ['of another video', () => composed(item, CARD, { videoSha256: sha('another') })],
    ['not measured', () => composed(item, CARD, { measured: { reason: 'it could not be read' } })],
    ['with errors', () => composed(item, [{ ...CARD[0], x: 200 }, CARD[1]])],
  ]) {
    write();
    assert.equal(problem(no(item, 'one-large-text')), 'failed', name);
    assert.match(found(no(item, 'one-large-text')).notes, /blind review: two large texts at once in frame 2$/m, name);
  }
});
