// Deterministic checks on assets and on the rendered video.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { earlierOn, readActions } from './actions.mjs';
import { binary, fingerprint, MIN_TEXT, painted, probe, SILENCE_LUFS } from './engine.mjs';
import { COMPOSITION, NOT_MEASURED, readComposition, verdict } from './composition.mjs';
import { attempts } from './external.mjs';
import { sha256File } from './hash.mjs';
import { selectProfile } from './platforms.mjs';
import { ATTEMPT, LOG, outcome, readLog, warningLines } from './render-log.mjs';
import { unfinished } from './render.mjs';
import { assetFile, lookOf, sourceHash, sourcesOf } from './shorts-engine.mjs';
import { loadLoudness } from './source.mjs';
import { loadStyle, styleChanges, styleRecord } from './style.mjs';

// It stops approving and publishing, not the record of what already happened.
export const UNFINISHED = 'a render that asked for another voice, recording or engine did not finish';

// How the notes start that say a video has no voice: it is not to be approved or published.
const SILENT = 'silent draft';
const DEMONSTRATION = 'demonstration';

/** Why the notes of "check" say this video has no real voice, or undefined. */
export function voiceless(notes, id) {
  const said = (kind) => notes.find((note) => note.startsWith(`work/${id}: ${kind}`));
  if (said(SILENT)) return { silent: true };
  const why = said(DEMONSTRATION);
  return why && { why: why.slice(`work/${id}: `.length) };
}

const LUFS_TOLERANCE = 1;
const STILL = 3; // seconds one picture may stay without moving before a note

// What the engine writes, so that players show the colors it drew.
const COLOR = { range: 'tv', matrix: 'bt709', primaries: 'bt709', transfer: 'bt709' };

/** Every image and clip used, and the music, needs a license file next to it. */
export function checkAssets(projectDir, artifacts, fail, id) {
  const { scenes = [], music } = artifacts['render-plan'] ?? {};
  const used = scenes.flatMap((scene) => scene.layers.filter((l) => ['image', 'clip'].includes(l.type)).map((l) => [l.type, l.asset]));
  if (music) used.push(['music', music.asset]);
  for (const [kind, asset] of used) {
    let file;
    try {
      file = assetFile(projectDir, asset, id);
    } catch (error) {
      fail('render-plan.json', error.message);
      continue;
    }
    if (existsSync(file) && !statSync(file).isFile()) {
      fail('render-plan.json', `${kind} "${asset}" is not a file`);
      continue;
    }
    let record = null;
    try {
      record = JSON.parse(readFileSync(`${file}.license.json`, 'utf8'));
    } catch { /* reported below */ }
    if (!record?.license || !record?.source) {
      fail('render-plan.json', `${kind} "${asset}" has no license file with "license" and "source" (${asset}.license.json)`);
    }
  }
}

export function checkRender({ projectDir, dir, id, artifacts, approvalBefore = artifacts.approval, validators, fail, note, reported }) {
  const video = join(dir, 'out', 'video.mp4');
  const external = Boolean(artifacts['render-plan']?.engine);
  const boxesFile = join(dir, 'out', external ? 'engine-report.json' : 'textBoxes.json');
  const hasVideo = existsSync(video);
  const attempt = readLog(join(dir, 'out', ATTEMPT));
  // One cut right after its video went in has no log of it yet: then nothing says whose the video is.
  const earlier = attempt && hasVideo && (attempt.status === 'failed' || readLog(join(dir, 'out', LOG))?.videoSha256 === sha256File(video));
  if (attempt) note([outcome(attempt, `out/${ATTEMPT}`), ...(earlier ? ['out/video.mp4 is from an earlier render.'] : []), ...(attempt.error ? [attempt.error] : []), ...warningLines(attempt, `out/${ATTEMPT}`).map((line) => `${attempt.engine} warned: ${line}`)].join('\n'));
  if (hasVideo) checkLog({ dir, video, external, artifacts, projectDir, note });
  if (hasVideo && external) checkComposition({ dir, video, artifacts: { ...artifacts, approval: approvalBefore }, projectDir, validators, fail, note });
  if (!hasVideo && !existsSync(boxesFile)) return;
  const profile = selectProfile(projectDir, artifacts.idea);

  let boxes = null;
  if (external) checkReport(boxesFile, { id, video: hasVideo ? video : null, profile, projectDir, artifacts, fail, note });
  else try {
    boxes = JSON.parse(readFileSync(boxesFile, 'utf8'));
  } catch {
    fail('out/textBoxes.json', 'missing or unreadable, so the safe area cannot be verified');
  }
  if (boxes && !validators['text-boxes'](boxes)) {
    fail('out/textBoxes.json', 'does not match its schema');
    boxes = null;
  }
  if (boxes) {
    checkBoxes(boxes, id, profile, artifacts, fail);
    checkSources(boxes, projectDir, artifacts, fail);
    checkOverlaps(boxes, { ...artifacts, approval: approvalBefore }, projectDir, hasVideo ? video : null, fail, note);
  }
  if (!hasVideo) return;
  // What the voice module or the take declared. One that declared nothing is a voice.
  const standIn = artifacts['render-plan']?.voice.standIn;
  if (standIn) {
    const next = `Choose a voice and render again: shortforge render ${id} --tts <name>, or --audio <file>`;
    note(`${DEMONSTRATION}: it has ${standIn} in place of a voice, so it cannot be approved. ${next}`);
    if (artifacts.approval) fail('approval.json', `a demonstration cannot be approved: it has ${standIn} in place of a voice. ${next}`);
  }
  if (existsSync(unfinished(projectDir, id))) {
    fail('out/video.mp4', `${UNFINISHED}, so this is still the previous video: run that render again, or render with the previous voice and engine (shortforge render ${id} --tts <name> or --audio <file>)`);
  }

  if (boxes && boxes.videoSha256 !== createHash('sha256').update(readFileSync(video)).digest('hex')) {
    fail('out/textBoxes.json', 'belongs to a different video: render again');
  }
  // A missing FFmpeg is recorded, so the reports of every other item survive.
  try {
    binary();
  } catch (error) {
    // The install steps are long: show them for the first item only.
    const message = reported.has(error.message) ? error.message.split('\n')[0] : error.message;
    reported.add(error.message);
    fail('out/video.mp4', `cannot be analyzed. ${message}`);
    return;
  }
  let info;
  try {
    info = probe(video);
  } catch (error) {
    fail('out/video.mp4', `cannot be analyzed: ${error.message.split('\n')[0]}`);
    return;
  }
  const bad = (message) => fail('out/video.mp4', message);
  if (info.width !== 1080 || info.height !== 1920) bad(`resolution is ${info.width}x${info.height}, expected 1080x1920`);
  const fps = artifacts['render-plan']?.fps;
  if (fps ? Math.abs(info.fps - fps) > 0.05 : info.fps < 23.9 || info.fps > 60) bad(`frame rate is ${info.fps} fps${fps ? `, the plan says ${fps}` : ''}`);
  const { min, max } = profile.seconds;
  if (info.seconds < min || info.seconds > max) bad(`duration ${info.seconds}s is outside ${min}-${max}s for ${profile.name}`);
  const planned = artifacts['render-plan']?.scenes.reduce((sum, s) => sum + s.seconds, 0);
  if (planned && Math.abs(info.seconds - planned) > 0.5) bad(`duration ${info.seconds}s does not match the plan (${planned.toFixed(2)}s): render again`);

  checkColor(info.color, bad, note, artifacts, projectDir, video);

  if (!info.hasAudio) {
    bad('loudness: there is no audio stream');
    return;
  }
  let target;
  try {
    target = loadLoudness(projectDir);
  } catch (error) {
    bad(error.message);
    return;
  }
  const silentDraft = artifacts['render-plan']?.voice.provider === 'silent' && info.lufs <= SILENCE_LUFS;
  if (silentDraft) {
    note(`${SILENT}: loudness not checked, and it cannot be approved`);
    if (artifacts.approval) fail('approval.json', 'a silent draft cannot be approved: render with a real voice');
  } else if (!(Math.abs(info.lufs - target) <= LUFS_TOLERANCE)) {
    bad(`loudness is ${info.lufs} LUFS, expected ${target} +/- ${LUFS_TOLERANCE}`);
  }
}

/**
 * How the frames are put together, by what the engine reported and by what the
 * finished video shows. With nothing to go by it is not taken as good. A video
 * already approved or out there is only told: another render would lose that.
 */
function checkComposition({ dir, video, artifacts, projectDir, validators, fail, note }) {
  const settled = approvedOrPublished(artifacts, projectDir, video);
  const { composition, reason } = readComposition(join(dir, 'out'), validators.composition);
  if (!composition) {
    if (settled) note(`the composition of this video was not measured: ${reason}`);
    else fail(`out/${COMPOSITION}`, `${NOT_MEASURED}: ${reason}. Render again, with a shorts-engine that reports it`);
    return;
  }
  const { errors, notes } = verdict(composition);
  if (settled) {
    if (errors.length) note(`the composition of this video has ${errors.length} kind(s) of problem by today's limits`);
    return;
  }
  for (const line of errors) fail(`out/${COMPOSITION}`, line);
  for (const line of notes) note(line);
}

/** Shows what the engine warned about while it made this video, and no other. */
function checkLog({ dir, video, external, artifacts, projectDir, note }) {
  const file = join(dir, 'out', LOG);
  const log = readLog(file);
  if (!log && existsSync(file)) note(`out/${LOG} cannot be read, so what the engine warned about is not known`);
  else if (!log) {
    if (external && !approvedOrPublished(artifacts, projectDir, video)) note(`there is no out/${LOG}, so what the engine warned about is not known: this video was made before renders kept one`);
  } else if (log.videoSha256 !== sha256File(video)) note(`out/${LOG} is of another render: its times and warnings are not of this video`);
  else if (log.warnings.length && approvedOrPublished(artifacts, projectDir, video)) {
    // Following the advice needs another render, which would lose the approval.
    note(`${log.engine} gave ${log.warnings.length} warning(s) for this video: see out/${LOG}`);
  } else for (const line of warningLines(log, `out/${LOG}`)) note(`${log.engine} warned: ${line}`);
}

/**
 * A video by another engine has no text boxes: that engine refuses a text that
 * does not fit or cannot be seen. What is checked here is that its report is of
 * this video, made from the script, plan and files there are now, and with
 * margins no smaller than the ones the platforms ask for today.
 */
function checkReport(file, { id, video, profile, projectDir, artifacts, fail, note }) {
  const bad = (message) => fail('out/engine-report.json', message);
  const { script, 'render-plan': plan } = artifacts;
  let report;
  try {
    report = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    bad('missing or unreadable, so the video cannot be tied to its script: render again');
    return;
  }
  if (report?.id !== id || report.engine !== plan.engine || !report.engineVersion || typeof report.engineVersion !== 'string') {
    bad(`does not name this video ("${id}"), its engine ("${plan.engine}") and the version: render again`);
    return;
  }
  if (video && report.videoSha256 !== createHash('sha256').update(readFileSync(video)).digest('hex')) bad('belongs to a different video: render again');
  if (!script) bad('a render needs a valid script.json to be verified');
  else if (report.sourceSha256 !== sourceHash(plan, script, projectDir)) bad(`${sourcesOf(plan)} changed since this render: render again`);
  const short = Object.keys(profile.safeArea).filter((side) => !(report.safeArea?.[side] >= profile.safeArea[side]));
  if (short.length) bad(`made with a smaller margin than ${profile.name} needs (${short.join(', ')}): render again`);
  if (plan.voice.provider === 'file') note(`${plan.engine} times the captions from the pauses of your recording: look at them before approving`);
  const still = plan.scenes.filter(({ seconds, layers }) => {
    const shots = layers.filter((l) => ['image', 'clip'].includes(l.type));
    return seconds > STILL && shots.length === 1 && shots[0].type === 'image' && !shots[0].move;
  });
  // Another render would lose the approval, so a video already approved or out there is not asked for one.
  if (still.length && !(video && approvedOrPublished(artifacts, projectDir, video))) note(`one picture stays still for a whole scene (${still.map((s) => `${s.scene}: ${s.seconds.toFixed(1)} s`).join(', ')}): give it "move", which needs "fit": "fill", or show another picture or clip in that scene, unless it is still on purpose`);
  // Only a note: the person approved the look they saw. A report from before styles has none.
  try {
    const changed = styleChanges(report.style ?? {}, styleRecord(loadStyle(projectDir), lookOf(plan), projectDir));
    if (changed.length) note(`the channel's style changed after this video was made (${changed.join(', ')}): the video is still good, and only a new render takes the new style`);
  } catch (error) {
    note(`cannot tell whether the channel's style changed after this video was made: ${error.message}`);
  }
}

// A wrong mark is an error. A missing one only warns: every video rendered
// before the marks has none, and it can still be approved and published.
function checkColor(color, bad, note, artifacts, projectDir, video) {
  const wrong = Object.keys(COLOR).filter((mark) => color[mark] && color[mark] !== COLOR[mark]);
  if (wrong.length) {
    bad(`color is marked ${wrong.map((mark) => `${mark} ${color[mark]}`).join(', ')}, expected ${wrong.map((mark) => `${mark} ${COLOR[mark]}`).join(', ')}: render again`);
    return;
  }
  const missing = Object.keys(COLOR).filter((mark) => !color[mark]);
  if (missing.length) {
    // Another render would leave the approval and the upload behind: a video
    // that is already out there is told about the marks, not asked to change.
    const ask = approvedOrPublished(artifacts, projectDir, video) ? '' : ': render again';
    note(`the video has no color mark for ${missing.join(', ')}, so players may show other colors than the ones drawn${ask}`);
  }
}

// A result a network already has, the statuses check.mjs counts as sent, plus
// "unknown": the upload may have arrived, and a new render would change the
// hash, so the policy could publish it twice.
const ON_NETWORK = ['uploaded', 'scheduled', 'published', 'unknown'];
// The same in the action log, where "planned" and "failed" sent nothing.
const SENT = ['submitted', 'confirmed', 'unknown'];

// This exact video is already approved by the human, or already on a network.
export function approvedOrPublished(artifacts, projectDir, video) {
  const sha = createHash('sha256').update(readFileSync(video)).digest('hex');
  if (artifacts.approval?.videoSha256 === sha) return true;
  if ((artifacts.publication?.results ?? []).some((r) => ON_NETWORK.includes(r.status) && r.videoSha256 === sha)) return true;
  // An upload cut off before its result was saved, or one noted from the
  // browser, is only in the action log.
  return [...new Set(readActions(projectDir).map((line) => line.network))]
    .some((network) => earlierOn(projectDir, network, sha)
      || [...attempts(projectDir, network).values()].some((a) => a.videoSha256 === sha && SENT.includes(a.state)));
}

/** The render must come from the script and plan as they are now. */
function checkSources(boxes, projectDir, artifacts, fail) {
  const report = (message) => fail('out/textBoxes.json', message);
  const { script } = artifacts;
  const plan = artifacts['render-plan'];
  if (!script || !plan) {
    report('a render needs a valid script.json and render-plan.json to be verified');
    return;
  }
  if (boxes.sourceSha256 !== fingerprint(plan, script, projectDir)) {
    report('the script, plan or images changed since this render: render again');
  }
  // Compare the words too, and make sure no text escaped the safe area check.
  const flat = (text) => text.split(/\s+/).filter(Boolean).join(' ');
  for (const scene of script.scenes) {
    const layers = plan.scenes.find((s) => s.scene === scene.id)?.layers.map((l) => l.type) ?? [];
    for (const [kind, expected] of [['text', scene.onScreen], ['caption', scene.narration], ['note', scene.note], ['label', scene.label]]) {
      if (!expected || !layers.includes(kind)) continue;
      const shown = boxes.boxes.filter((b) => b.scene === scene.id && b.kind === kind).map((b) => b.text).join(' ');
      if (flat(shown) !== flat(expected)) report(`scene ${scene.id}: the ${kind} shown does not match the script`);
    }
  }
}

/**
 * Two texts on screen at the same time may not cover each other: letters on
 * letters, or the plate of the one drawn later over the letters of the other.
 * Boxes that cross only in their empty part are a note. A video already approved
 * or out there is only told: another render would lose that.
 */
function checkOverlaps(boxes, artifacts, projectDir, video, fail, note) {
  const crossing = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x)
    && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
  const paint = (box) => {
    // With no size, nothing says where the letters are: the whole box counts.
    if (!box.size) return { ink: box, plate: null };
    const layers = artifacts['render-plan']?.scenes.find((s) => s.scene === box.scene)?.layers ?? [];
    return painted(box, {
      image: layers.some((l) => l.type === 'image'),
      plain: layers.some((l) => l.type === 'caption' && l.plate === false),
    });
  };
  const found = [];
  boxes.boxes.forEach((a, i) => {
    // The boxes are listed in the order they are drawn: "b" goes over "a".
    for (const b of boxes.boxes.slice(i + 1)) {
      // Times that only touch are one text taking the place of another.
      if (!(a.start < b.end && b.start < a.end) || !crossing(a, b)) continue;
      const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      const under = paint(a).ink;
      const { ink, plate } = paint(b);
      const texts = `${a.kind} "${a.text}" and ${b.kind} "${b.text}"`;
      const size = `${across} px across and ${down} px down`;
      const title = [a.kind, b.kind].includes('text');
      found.push(crossing(under, ink) || (plate && crossing(under, plate))
        ? { covered: true, title, line: `scene ${a.scene}: ${texts} are drawn over each other, ${size}` }
        : { covered: false, line: `scene ${a.scene}: the boxes of ${texts} cross, ${size}, but neither covers the other: look at it before approving` });
    }
  });
  const spared = found.some((f) => f.covered) && video && approvedOrPublished(artifacts, projectDir, video);
  for (const { covered, title, line } of found) {
    if (!covered || spared) note(line);
    else fail('out/textBoxes.json', `${line}: shorten one of them${title ? ' or lower the title\'s "size"' : ''}, then render again`);
  }
}

function checkBoxes(boxes, id, profile, artifacts, fail) {
  const report = (message) => fail('out/textBoxes.json', message);
  if (boxes.id !== id) report(`id "${boxes.id}" does not match folder "${id}"`);
  const { top, right, bottom, left } = profile.safeArea;
  for (const box of boxes.boxes) {
    // Credits and captions must stay legible when the video is shown small.
    if ((box.kind === 'note' || box.kind === 'caption') && !(box.size >= MIN_TEXT)) {
      report(`${box.kind} "${box.text}" is ${box.size ? `${box.size}px` : 'of unknown size'}, under the minimum of ${MIN_TEXT}px (2% of the frame height): render again`);
    }
    if (box.x < left || box.y < top || box.x + box.width > boxes.width - right || box.y + box.height > boxes.height - bottom) {
      report(`${box.kind} "${box.text}" is outside the safe area of ${profile.name}`);
    }
  }
}
