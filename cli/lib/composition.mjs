// Whether each frame is well put together: texts in the middle, with room between
// them and off the edges of a picture, and one large text at a time.
//
// out/composition.json has where shorts-engine drew every text and picture, what
// comes out of it, and where the texts are in the finished video. "render" and
// "check" say it in a few lines, the same ones: verdict().
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256File } from './hash.mjs';
import { measure, NEVER_STILL } from './measure.mjs';

export const COMPOSITION = 'composition.json';

const CENTER = 8; // pixels the middle of a text can be off the line it goes on: see axisOf()
const USABLE = 0.75; // of the safe area's width, the least left for texts in the middle of the frame
const GAP = 30; // pixels between two blocks, and between a text and the edge of a band
const ROOM = 60; // what the engine leaves there when it can
const INSIDE = 28; // pixels between the texts of one block, such as a number and its label
const TOGETHER = 0.5; // seconds two large texts can be on screen at once
const BAND = 0.45; // of the frame, the least a picture shown in a band should take
const SLOW = 0.5; // the speed under which a clip looks jerky

/** The large texts, which ask to be read alone. */
const LARGE = { title: 'title', number: 'number', caption: 'captions' };
// When the engine does not know which words say the number, it stays to the end of the scene.
const UNKNOWN_NUMBER = ['NUMERO_SIN_RECONOCER', 'DICE_REPETIDO'];

const right = (b) => b.x + b.width;
const bottom = (b) => b.y + b.height;
const middle = (b) => b.x + b.width / 2;
const meet = (a, b) => Math.min(a.end, b.end) - Math.max(a.start, b.start); // frames both are there
/** The pixels between two boxes, negative when they overlap. */
const apart = (a, b) => Math.max(a.x - right(b), b.x - right(a), a.y - bottom(b), b.y - bottom(a));

/** How far a text is from the edges of a picture, negative when it goes over one. The sides of the frame are no edge. */
function fromEdge(box, picture, frame) {
  const outside = apart(box, picture);
  if (outside >= 0) return outside;
  return Math.min(...[
    [picture.x > 0, box.x - picture.x], [right(picture) < frame.width, right(picture) - right(box)],
    [picture.y > 0, box.y - picture.y], [bottom(picture) < frame.height, bottom(picture) - bottom(box)],
  ].filter(([edge]) => edge).map(([, distance]) => distance));
}

/** The part of the frame a picture takes. */
function share({ x, y, width, height }, frame) {
  const [w, h] = [Math.min(frame.width, x + width) - Math.max(0, x), Math.min(frame.height, y + height) - Math.max(0, y)];
  return Math.round((Math.max(0, w) * Math.max(0, h) * 1000) / (frame.width * frame.height)) / 1000;
}

/** What comes out of where things are in a scene. */
function work({ start, end, texts, pictures }, frame) {
  const gaps = texts.flatMap((a, i) => texts.slice(i + 1).filter((b) => meet(a, b) > 0 && !(a.kind === 'caption' && b.kind === 'caption'))
    .map((b) => ({ texts: [a.id, b.id], pixels: Math.round(apart(a.box, b.box)), sameBlock: a.block === b.block })));
  const edges = pictures.flatMap((picture, i) => (picture.band ? texts.filter((t) => meet(t, picture) > 0) : [])
    .map((t) => ({ text: t.id, picture: i, pixels: Math.round(fromEdge(t.box, picture.box, frame)) })).filter((e) => Number.isFinite(e.pixels)));
  const together = new Map(); // which large texts are at once, from when and for how many frames
  for (let n = start; n < end; n += 1) {
    const now = new Set(texts.filter((t) => t.start <= n && n < t.end).map((t) => LARGE[t.kind]));
    const kinds = Object.values(LARGE).filter((kind) => now.has(kind));
    if (kinds.length < 2) continue;
    const which = together.get(kinds.join()) ?? { kinds, from: n, frames: 0 };
    which.frames += 1;
    together.set(kinds.join(), which);
  }
  const lasts = (frames) => Math.round((frames / frame.fps) * 100) / 100;
  const at = [...together.values()];
  return {
    centers: Object.fromEntries(texts.map((t) => [t.id, Math.round(middle(t.box))])),
    gaps, edges,
    twoLargeTexts: { seconds: lasts(at.reduce((sum, { frames }) => sum + frames, 0)), which: at.map(({ kinds, from, frames }) => ({ kinds, from, seconds: lasts(frames) })) },
    pictureShare: pictures.map((p) => share(p.box, frame)),
  };
}

const quote = (text) => {
  const line = text.replace(/\s+/g, ' ');
  return `"${line.length > 40 ? `${line.slice(0, 39)}…` : line}"`;
};
const place = (b) => `x=${Math.round(b.x)} y=${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;
const range = (numbers) => {
  const [least, most] = [Math.min(...numbers), Math.max(...numbers)];
  return least === most ? `${least}` : `${least} to ${most}`;
};

/**
 * Where the middle of every text goes: the middle of the frame. When the safe area is
 * so far to one side that this would leave less than USABLE of its width, the middle
 * of the area. The engine has the same rule.
 */
export function axisOf({ width }, { left, right: edge }) {
  const half = width / 2;
  return 2 * Math.min(half - left, edge - half) >= USABLE * (edge - left) ? { x: half, of: 'the frame' } : { x: Math.round((left + edge) / 2), of: 'the safe area' };
}

/** Why a number and the captions are up together, and what to change. */
function numberWithCaptions(scene, warnings) {
  const warned = (codes) => warnings.some((w) => w.scene === scene.id && codes.includes(w.code));
  if (warned(['NUMERO_CON_SUBTITULOS'])) return 'the voice goes on before the number can be read: give the number its own sentence in "narration", or say something longer with it';
  if (warned(UNKNOWN_NUMBER)) {
    return 'the engine does not know which words say the number, so it stays to the end: write those words in "says" of the number, as the narration has them';
  }
  const numbers = scene.texts.filter((t) => t.kind === 'number');
  // Each value it goes through is a text of its own.
  if (numbers.length > 1) return 'the number comes in before the voice says it, to count up: take "countUp" out';
  if (numbers.every((t) => t.end >= scene.end)) return 'the number stays to the end of the scene, as the voice does not say it or goes on with it there: write in "says" of the number the words that say it, and set its "at" to them or take "at" out';
  return 'the number comes in before the voice says it: set its "at" to the word of the number, or take "at" out';
}

/**
 * What is wrong with a composition ("errors") and what to look at ("notes"). One
 * line for each kind of problem: where it is seen first, what was measured and
 * the limit, and how many texts have it.
 */
export function verdict({ frame, safeArea, scenes, warnings = [], measured }) {
  const found = { errors: [], notes: [] };
  const works = scenes.map((scene) => work(scene, frame));
  const seconds = (n) => (n / frame.fps).toFixed(1);
  // Every case of a rule, in the order of the video: { scene, frame, words, ...what the lines need }.
  const cases = (list) => scenes.flatMap((scene, i) => list(scene, works[i], Object.fromEntries(scene.texts.map((t) => [t.id, t]))).map((c) => ({ scene: scene.id, ...c })))
    .sort((a, b) => a.frame - b.frame);
  const say = (into, all, { one, many, what = 'texts' }) => {
    if (!all.length) return;
    const [first] = all;
    const where = `scene ${first.scene}, ${seconds(first.frame)} s`;
    const count = new Set(all.map((c) => c.scene)).size;
    into.push(all.length === 1 ? `${where}: ${one(first)}`
      : `${all.length} ${what} in ${count} scene${count > 1 ? 's' : ''} ${many(all)}. The first, ${where}: ${one(first)}`);
  };
  const { errors, notes } = found;
  const seen = new Map((measured.texts ?? []).map((m) => [`${m.scene} ${m.id}`, m]));
  const inVideo = (scene, t) => seen.get(`${scene.id} ${t.id}`);
  const { x: center, of } = axisOf(frame, safeArea);

  // Where the engine says it is, or where the video shows it when that is worse. While a
  // number counts up, its values keep the right side of the last one, so the digits stay
  // still: only the last one goes on the middle.
  const passing = (t, { texts }) => t.kind === 'number' && texts.some((next) => next.kind === 'number' && next.start >= t.end);
  say(errors, cases((scene) => scene.texts.filter((t) => !passing(t, scene)).map((t) => {
    const m = inVideo(scene, t);
    return { frame: t.start, words: t.text, x: Math.round([middle(t.box), ...(m?.status === 'match' ? [middle(m.measured)] : [])].sort((a, b) => Math.abs(b - center) - Math.abs(a - center))[0]) };
  }).filter(({ x }) => Math.abs(x - center) > CENTER)), {
    one: (c) => `${quote(c.words)} is centered at x=${c.x}, ${of} at ${center} (limit ${CENTER})`,
    many: (all) => `are centered at x=${range(all.map((c) => c.x))}, ${of} at ${center} (limit ${CENTER})`,
  });

  const edges = cases((scene, { edges: near }, text) => near.map((e) => ({ frame: Math.max(text[e.text].start, scene.pictures[e.picture].start), words: text[e.text].text, pixels: e.pixels })));
  say(errors, edges.filter((c) => c.pixels < 0), {
    one: (c) => `${quote(c.words)} goes ${-c.pixels} px over the edge of the picture (limit: all inside or all outside)`,
    many: (all) => `go over the edge of the picture, by ${range(all.map((c) => -c.pixels))} px`,
  });
  const nearEdge = (limit) => ({
    one: (c) => `${quote(c.words)} is ${c.pixels} px from the edge of the picture (${limit})`,
    many: (all) => `are ${range(all.map((c) => c.pixels))} px from the edge of the picture`,
  });
  say(errors, edges.filter((c) => c.pixels >= 0 && c.pixels < GAP), nearEdge(`limit ${GAP}`));
  say(notes, edges.filter((c) => c.pixels >= GAP && c.pixels < ROOM), nearEdge(`${ROOM} is better`));

  const gaps = cases((scene, { gaps: all }, text) => all.map(({ texts: [a, b], pixels, sameBlock }) => ({ frame: Math.max(text[a].start, text[b].start), words: [text[a].text, text[b].text], pixels, sameBlock })));
  const between = (limit) => ({
    what: 'pairs of texts',
    one: (c) => `${c.words.map(quote).join(' and ')} ${c.pixels < 0 ? `overlap by ${-c.pixels} px` : `are ${c.pixels} px apart`} (${limit})`,
    many: (all) => `are ${range(all.map((c) => c.pixels))} px apart`,
  });
  say(errors, gaps.filter((c) => c.sameBlock && c.pixels < INSIDE), between(`limit ${INSIDE}`));
  say(errors, gaps.filter((c) => !c.sameBlock && c.pixels < GAP), between(`limit ${GAP}`));
  say(notes, gaps.filter((c) => !c.sameBlock && c.pixels >= GAP && c.pixels < ROOM), between(`${ROOM} is better`));

  // One line for each cause, as each has its own way out. The limit is for the whole
  // scene: with more than one pair in it, the line names them all.
  const cause = (kinds, scene) => (!kinds.includes('captions') ? 'show one of them at a time'
    : kinds.includes('number') ? numberWithCaptions(scene, warnings) : 'the voice says other words than the title: write in "onScreen" the words it says, or leave the title out of the scene');
  const both = cases((scene, { twoLargeTexts: { seconds: long, which } }) => (long > TOGETHER ? [{
    frame: which[0].from, long, pairs: which.map(({ kinds, seconds: part }) => ({ kinds: `the ${kinds.join(' and the ')}`, part })),
    why: [...new Set(which.map(({ kinds }) => cause(kinds, scene)))].join('; and '),
  }] : []));
  for (const all of Map.groupBy(both, (c) => c.why).values()) {
    say(errors, all, {
      what: 'times',
      one: (c) => `${c.pairs.length === 1 ? `${c.pairs[0].kinds} are on screen together for ${c.long} s`
        : `two large texts are on screen together for ${c.long} s in all, ${c.pairs.map(({ kinds, part }) => `${kinds} for ${part} s`).join(' and ')}`} (limit ${TOGETHER}). In this case ${c.why}`,
      many: (list) => `two large texts are on screen together, for ${range(list.map((c) => c.long))} s`,
    });
  }

  const results = (status) => cases((scene) => scene.texts.map((t) => ({ ...inVideo(scene, t), frame: t.start, words: t.text }))
    .filter((c) => (c.status ?? 'not-measured') === status));
  say(errors, results('off'), {
    one: (c) => `${quote(c.words)} is not where the engine says in the video: declared ${place(c.declared)}, measured ${place(c.measured)}`,
    many: () => 'are not where the engine says in the video',
  });
  say(errors, results('not-found'), {
    one: (c) => `${quote(c.words)} is not seen in the video: declared ${place(c.declared)}, nothing like it there`,
    many: () => 'are not seen in the video',
  });
  const unknown = results('not-measured');
  if (unknown.length && unknown.length === scenes.reduce((sum, { texts }) => sum + texts.length, 0)) {
    // Nothing in the video backs what the engine says, so that is not taken as good.
    const [first] = unknown;
    errors.push(`the composition was not measured: no text could be found in the video for sure, so nothing backs what shorts-engine says. The first, scene ${first.scene}, ${seconds(first.frame)} s: ${quote(first.words)}${first.reason ? `: ${first.reason}` : ''}. ${first.reason === NEVER_STILL
      ? 'Leave the texts on screen for longer, with more words in "narration", and render again' : 'Use another picture behind the texts, or a "crop" of it with fewer light shapes, and render again'}`);
  } else say(notes, unknown, {
    one: (c) => `${quote(c.words)} could not be measured in the video${c.reason ? `: ${c.reason}` : ''}`,
    many: () => 'could not be measured in the video',
  });

  const pictures = cases((scene, { pictureShare }) => scene.pictures.map((p, i) => ({ frame: p.start, ...p, part: Math.round(pictureShare[i] * 100), small: p.band && pictureShare[i] < BAND })));
  say(notes, pictures.filter((c) => c.small), {
    what: 'pictures',
    one: (c) => `${c.source} is in a band that takes ${c.part}% of the frame (${BAND * 100}% is better): "fit": "fill" shows it full screen`,
    many: (all) => `are in a band that takes ${range(all.map((c) => c.part))}% of the frame`,
  });
  say(notes, pictures.filter((c) => c.type === 'clip' && c.speed < SLOW), {
    what: 'clips',
    one: (c) => `${c.source} goes at ${c.speed} of its speed, and under ${SLOW} it looks jerky`,
    many: (all) => `go at ${range(all.map((c) => c.speed))} of their speed`,
  });
  return found;
}

/**
 * Measures the video and writes out/composition.json. "composition" is what the
 * engine reported, in ShortForge's names. A video that cannot be measured says so
 * in the file: the render is not lost, and "check" does not take it as good.
 */
export async function writeComposition(out, { id, engine, engineVersion, composition }) {
  const video = join(out, 'video.mp4');
  let measured;
  try {
    measured = { texts: await measure(video, composition) };
  } catch (error) {
    measured = { reason: error.message };
  }
  const { scenes, ...rest } = composition;
  writeFileSync(join(out, COMPOSITION), `${JSON.stringify({
    version: 1, id, engine, engineVersion, videoSha256: sha256File(video), ...rest, measured,
    scenes: scenes.map((scene) => ({ ...scene, measures: work(scene, composition.frame) })),
  }, null, 2)}\n`);
}

/** The composition of a video, or the reason why there is none to go by. */
export function readComposition(out, valid) {
  const file = join(out, COMPOSITION);
  if (!existsSync(file)) return { reason: 'the shorts-engine that made it does not report it, or not in a way this version of ShortForge reads' };
  let composition;
  try {
    composition = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { reason: `out/${COMPOSITION} cannot be read` };
  }
  if (!valid(composition)) return { reason: `out/${COMPOSITION} does not match its schema (${valid.errors[0].instancePath || '/'} ${valid.errors[0].message})` };
  if (composition.videoSha256 !== sha256File(join(out, 'video.mp4'))) return { reason: `out/${COMPOSITION} is of another video` };
  if (composition.measured.reason) return { reason: `the finished video could not be read (${composition.measured.reason})` };
  return { composition };
}

export const NOT_MEASURED = 'the composition was not measured, so nothing says whether the texts are centered, clear of the pictures and one at a time';
