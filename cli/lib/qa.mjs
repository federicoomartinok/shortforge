// Prepares the only folder the blind reviewer may read.
import { createCanvas, Image } from '@napi-rs/canvas';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { approvedOrPublished } from './check-render.mjs';
import { readComposition, verdict } from './composition.mjs';
import { probe, SHEET } from './engine.mjs';
import { selectProfile } from './platforms.mjs';
import { loadValidators } from './schemas.mjs';
import { sourceHash, sourcesOf } from './shorts-engine.mjs';
import { loadLoudness } from './source.mjs';
import { workItem } from './render.mjs';

/** The questions a sheet with marks asks of every report, by the "id" of their check. */
export const SHEET_QUESTIONS = ['centered', 'edges', 'one-large-text'];

const hashOf = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const jsonOf = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * What the record beside the sheet says: "old" with none (a sheet from before
 * the marks), "changed" when it is not of this sheet, or "marked" with its fields.
 */
export function sheetRecord(workDir) {
  const file = join(workDir, 'out', 'sheet.json');
  if (!existsSync(file)) return { state: 'old' };
  const record = jsonOf(file);
  const sheet = join(workDir, 'out', 'sheet.jpg');
  if (!record?.sheetSha256 || !existsSync(sheet) || hashOf(sheet) !== record.sheetSha256) return { state: 'changed' };
  return { ...record, state: 'marked' };
}

/**
 * Whether this video is already approved or on a network: nothing about its sheet
 * stops it, or asks for a render that would leave the approval behind.
 */
export function settled(workDir) {
  const artifacts = { approval: jsonOf(join(workDir, 'approval.json')), publication: jsonOf(join(workDir, 'publication.json')) };
  const video = join(workDir, 'out', 'video.mp4');
  return existsSync(video) && approvedOrPublished(artifacts, join(workDir, '..', '..'), video);
}

/** What to say of a video still to be approved whose sheet has no record, or null. */
export const unrecorded = (workDir, id) => (sheetRecord(workDir).state === 'old' && !settled(workDir)
  ? `no out/sheet.json, so the blind review is not asked whether the texts are centered: run "shortforge render ${id}" and the blind QA again to have it asked`
  : null);

export const SHEET_CHANGED = 'out/sheet.json is not of the out/sheet.jpg beside it: run "shortforge render" again';
export const unanswered = (ids) => `qa-report.json lacks one answer per frame of the sheet for ${ids.join(', ')}, "not-applicable" being only for a frame with no text: run "shortforge qa-prep" and blind QA again`;

// Which frames have text is not recorded, so what is told apart is an answer that
// no frame has any, on a video whose script has texts.
const written = (workDir) => Boolean(jsonOf(join(workDir, 'script.json'))?.scenes?.some((s) => s.narration || s.onScreen || s.note || s.label || s.number));

// The composition of this video was measured and has no error, so "check" has
// held it to its limit of two large texts at once.
function measuredRight(workDir) {
  const { composition } = readComposition(join(workDir, 'out'), loadValidators().composition);
  return Boolean(composition) && !verdict(composition).errors.length;
}

/**
 * What a report of the video now in "workDir" says to the questions of its sheet.
 * Nothing is asked of a sheet from before the marks, or about another video.
 * "blocks" is decided here and not by the reviewer: a "no" stops a video of
 * another engine, and is a note on one of the built-in engine. "noted" has the
 * questions of another engine that do not stop it: two large texts at once, when
 * its composition was measured and is right.
 */
export function sheetAnswers(report, workDir, videoSha256) {
  const none = { missing: [], no: [], blocks: false, noted: [] };
  const video = join(workDir, 'out', 'video.mp4');
  if (!existsSync(video) || hashOf(video) !== videoSha256) return none;
  const sheet = sheetRecord(workDir);
  if (sheet.state !== 'marked') return { ...none, changed: sheet.state === 'changed' && !settled(workDir) };
  const asked = SHEET_QUESTIONS.map((id) => ({ id, checks: report.checks.filter((c) => c.id === id) }));
  const texts = written(workDir);
  const answered = ({ frames }) => frames?.length === sheet.frames && !(texts && frames.every((a) => a === 'not-applicable'));
  const no = asked.flatMap(({ checks }) => checks).filter((c) => c.answer === 'no' || c.frames?.includes('no'));
  const blocks = Boolean(jsonOf(join(workDir, 'render-plan.json'))?.engine);
  return {
    missing: asked.filter(({ checks }) => checks.length !== 1 || !answered(checks[0])).map(({ id }) => id),
    no,
    blocks,
    noted: blocks && no.some((c) => c.id === 'one-large-text') && measuredRight(workDir) ? ['one-large-text'] : [],
  };
}

const WRONG = { centered: 'texts off center', edges: 'text on the edge of a picture', 'one-large-text': 'two large texts at once' };

/** Numbers in order, as "2-3, 8". */
const ranges = (numbers) => numbers
  .reduce((runs, n) => {
    if (n === runs.at(-1)?.[1] + 1) runs.at(-1)[1] = n;
    else runs.push([n, n]);
    return runs;
  }, [])
  .map(([from, to]) => (from === to ? from : `${from}-${to}`))
  .join(', ');

/** A line for each question of the sheet answered "no", with its frames. */
export const sheetLines = ({ no, blocks, noted = [] }) => no.map(({ id, frames = [] }) => {
  const at = frames.flatMap((answer, i) => (answer === 'no' ? [i + 1] : []));
  const where = at.length ? ` in frame${at.length > 1 ? 's' : ''} ${ranges(at)}` : '';
  const why = !blocks ? ' (a note: it does not stop a video of the built-in engine)'
    : noted.includes(id) ? ' (a note: check measured the composition of this video and found no error)' : '';
  return `blind review: ${WRONG[id]}${where}${why}`;
});

// Whether a qa-report backs this exact video: null when it does, otherwise
// 'missing' (none, invalid or of another item), 'stale' (of another render),
// 'sheet' (the sheet's record is not of it), 'incomplete' (questions of the sheet
// unanswered) or 'failed'. "approve", "publish-plan" and "schedule run" all ask here.
export function blindQaProblem(report, id, videoSha256, workDir) {
  if (!report || !loadValidators()['qa-report'](report) || report.id !== id) return 'missing';
  if (report.videoSha256 !== videoSha256) return 'stale';
  const sheet = sheetAnswers(report, workDir, videoSha256);
  if (sheet.changed) return 'sheet';
  // A review that did not pass says so before what else it lacks.
  if (report.verdict !== 'pass' || report.checks.some((c) => !c.id && c.blocking && c.answer === 'no')) return 'failed';
  if (sheet.missing.length) return 'incomplete';
  if (sheet.blocks && sheet.no.some((c) => !sheet.noted.includes(c.id))) return 'failed';
  return null;
}

// A question about the review itself, not about color-blind viewers.
const BLIND = /(?<!colou?r[\s-])\b(?:blind|cieg[ao]s?)\b(?!\s+(?:al|a los?)\s+colou?r)/i;

// Older reports can disclose a non-blind review in the checklist alone.
export function reportedBlind(qa) {
  const disclosure = /\b(?:non[- ]blind|not (?:a )?blind|no (?:fue |es |era )?(?:a )?cieg[ao]s?|no fue (?:una )?revisi[oó]n ciega)\b/i;
  for (const { question, answer, evidence } of qa.checks) {
    if (disclosure.test(evidence) || (answer === 'yes' && disclosure.test(question))) return false;
    if (answer === 'no' && BLIND.test(question) && !disclosure.test(question)) return false;
  }
  return qa.blind ?? null;
}

const OLD_SHEET = 'this sheet was made by an earlier version and has no center line, so whether the texts are centered cannot be judged from it. Run "shortforge render" again to get one that has it';

/**
 * Cuts the sheet into a page per row, into "target": a long sheet is scaled down
 * to be read, and its texts and edges are lost with it. A row is 1520 x 712,
 * within 1568 px and 1568 tokens of 28 x 28 px, the least Claude models take
 * without scaling. Returns each page's file and the numbers of its frames.
 */
export function sheetPages(sheet, target) {
  const image = new Image();
  image.src = readFileSync(sheet);
  const { width, height, gap, label } = SHEET;
  const [across, down] = [width + gap, height + label + gap];
  const columns = Math.round((image.width - gap) / across);
  const rows = Math.round((image.height - gap) / down);
  return Array.from({ length: rows }, (_, row) => {
    const page = createCanvas(image.width, down + gap);
    const ctx = page.getContext('2d');
    ctx.drawImage(image, 0, -row * down);
    // The last row may not be full: a cell with a frame has white in its label.
    const used = Array.from({ length: columns }, (__, i) => i)
      .filter((i) => ctx.getImageData(gap + i * across, gap + height, width, label).data.some((v, k) => k % 4 !== 3 && v > 220));
    const file = `sheet-${String(row + 1).padStart(2, '0')}.jpg`;
    writeFileSync(join(target, file), page.toBuffer('image/jpeg', 92));
    return { file, frames: used.map((i) => row * columns + i + 1) };
  });
}

export function prepareQa(projectDir, id, { warn = console.warn } = {}) {
  const workDir = workItem(projectDir, id);
  const out = (name) => join(workDir, 'out', name);
  for (const name of ['video.mp4', 'sheet.jpg', 'cover.jpg']) {
    if (!existsSync(out(name))) throw new Error(`work/${id}/out/${name} is missing: run "shortforge render ${id}" first`);
  }
  // A blind review of an older script would pass for a review of this one.
  const read = (file) => (existsSync(join(workDir, file)) ? JSON.parse(readFileSync(join(workDir, file), 'utf8')) : null);
  const [plan, script] = ['render-plan.json', 'script.json'].map(read);
  const record = read(plan?.engine ? 'out/engine-report.json' : 'out/textBoxes.json');
  if (record && plan && script && record.sourceSha256 !== sourceHash(plan, script, projectDir)) {
    throw new Error(`work/${id}/out/video.mp4 is out of date: ${sourcesOf(plan)} changed since this render. Run "shortforge render ${id}" first`);
  }
  const sheet = sheetRecord(workDir);
  if (sheet.state === 'changed') throw new Error(SHEET_CHANGED);
  if (sheet.state === 'old') warn(`WARNING: ${OLD_SHEET}`);
  const target = join(workDir, 'qa-input');
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target);
  const pages = sheetPages(out('sheet.jpg'), target);
  copyFileSync(out('cover.jpg'), join(target, 'cover.jpg'));

  // Technical facts only: no title, brief or script text.
  const ideaFile = join(workDir, 'idea.json');
  const idea = existsSync(ideaFile) ? JSON.parse(readFileSync(ideaFile, 'utf8')) : null;
  const { name, safeArea } = selectProfile(projectDir, idea);
  const info = probe(out('video.mp4'));
  writeFileSync(join(target, 'video.json'), `${JSON.stringify({
    id,
    video: 'out/video.mp4',
    videoSha256: createHash('sha256').update(readFileSync(out('video.mp4'))).digest('hex'),
    ...(script ? { language: script.language } : {}), // numbers are written its way
    ...info,
    lufs: Number.isFinite(info.lufs) ? info.lufs : null,
    targetLufs: loadLoudness(projectDir),
    platform: name,
    safeArea,
    sheetPages: pages,
    ...(sheet.state === 'marked' ? { sheetFrames: sheet.frames, sheetMarks: sheet.marks } : { sheetNote: OLD_SHEET }),
  }, null, 2)}\n`);
  return target;
}
