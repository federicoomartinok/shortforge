// Notes for "check": a picture or a drawing that stays still on screen for too
// long. A picture without "move" is still from the moment it enters until the
// next one does or its scene ends, whatever the texts over it do. So is the last
// frame a clip with "freeze" holds once it is over. What moves inside a clip is
// not looked at.
//
// Seconds are only said when they are known: from the composition of the video
// there is now, from the plan's seconds when the video was made from this plan,
// and before that only between two "at" the plan itself fixes.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { approvedOrPublished } from './check-render.mjs';
import { COMPOSITION } from './composition.mjs';
import { sha256File } from './hash.mjs';
import { readJson } from './items.mjs';
import { SHORTS_ENGINE, sourceHash, tools } from './shorts-engine.mjs';

const isShot = (layer) => layer.type === 'image' || layer.type === 'clip';

/** What is left of a span once the spans a number counts in are taken out. */
function without([from, to], counting) {
  let left = [[from, to]];
  for (const [a, b] of counting) left = left.flatMap(([s, e]) => [[s, Math.min(e, a)], [Math.max(s, b), e]]).filter(([s, e]) => e > s);
  return left;
}

/** The seconds in which a number of a scene counts up: each value it goes through is a text of its own. */
function countingIn({ texts }, fps) {
  const values = texts.filter((t) => t.kind === 'number').sort((a, b) => a.start - b.start);
  return values.length > 1 ? [[values[0].start / fps, values.at(-1).start / fps]] : [];
}

/** How long the file of a clip lasts, in seconds, or nothing when it cannot be told. */
function clipSeconds(file) {
  const { stdout } = spawnSync(tools().ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  try {
    const { streams, format } = JSON.parse(stdout);
    const seconds = Number(streams?.[0]?.duration ?? format?.duration);
    return seconds > 0 ? seconds : undefined;
  } catch {
    return undefined;
  }
}

/** The second of a clip's shot from which it holds its last frame, or nothing when it does not. */
function frozenFrom(projectDir, layer, [from, to]) {
  if (!layer.freeze) return undefined;
  let length;
  try {
    length = clipSeconds(resolve(projectDir, layer.asset));
  } catch {
    return undefined; // without FFmpeg, "check" says so elsewhere
  }
  if (length === undefined) return undefined;
  const moving = Math.max(0, length - (layer.start ?? 0)) / (layer.speed ?? 1);
  return from + moving < to ? from + moving : undefined;
}

/** The pictures and clips of each scene with the seconds of the video they are on, as the composition has them. */
function fromComposition(plan, { frame, scenes }) {
  return plan.scenes.flatMap((scene, i) => {
    const drawn = scenes.find((s) => s.id === scene.scene);
    if (!drawn) return [];
    const shots = scene.layers.map((layer, j) => ({ layer, j })).filter(({ layer }) => isShot(layer));
    const counting = countingIn(drawn, frame.fps);
    return shots.flatMap(({ layer, j }, k) => {
      const picture = drawn.pictures[k];
      return picture?.source === layer.asset ? [{ scene, i, j, layer, span: [picture.start / frame.fps, picture.end / frame.fps], counting, clock: 'video' }] : [];
    });
  });
}

/**
 * The same from the plan alone. "timed" says its seconds are those of the video
 * there is. Without that, only a shot between two moments of the same kind has a
 * known length: from the start of the scene, or back from its end.
 */
function fromPlan(plan, timed, countUp) {
  let before = 0;
  return plan.scenes.flatMap((scene, i) => {
    const offset = before;
    before += scene.seconds;
    const shots = scene.layers.map((layer, j) => ({ layer, j })).filter(({ layer }) => isShot(layer));
    // While a number counts nothing is still, and the plan does not say when it does.
    if (countUp && scene.layers.some((l) => l.type === 'number')) return [];
    const equal = shots.slice(1).every(({ layer }) => layer.at === undefined);
    /** A moment as [what it is counted from, seconds]. */
    const moment = (k) => {
      if (k === 0) return ['start', 0];
      if (k === shots.length) return ['end', 0];
      const { at } = shots[k].layer;
      if (typeof at === 'number') return ['start', at];
      const back = /^end(?:-(\d+(?:\.\d+)?))?$/.exec(at ?? '');
      return back ? ['end', -Number(back[1] ?? 0)] : null;
    };
    return shots.flatMap(({ layer, j }, k) => {
      const [a, b] = [moment(k), moment(k + 1)];
      const found = { scene, i, j, layer, counting: [] };
      if (timed) {
        const second = (m, n) => (equal ? (n * scene.seconds) / shots.length : m && (m[0] === 'start' ? m[1] : scene.seconds + m[1]));
        const [from, to] = [second(a, k), second(b, k + 1)];
        return typeof from === 'number' && typeof to === 'number' ? [{ ...found, span: [offset + from, offset + to], clock: 'video' }] : [];
      }
      if (!a || !b || a[0] !== b[0]) return [];
      return [{ ...found, span: [a[1], b[1]], clock: a[0] }];
    });
  });
}

const said = (seconds, limit) => seconds.toFixed(seconds.toFixed(1) === limit.toFixed(1) ? 2 : 1);

/**
 * One note for each picture or clip that stays still for more than "limit"
 * seconds. A video already approved or out there is not asked to change.
 */
export function stillNotes({ projectDir, dir, artifacts, approval, limit, countUp, validators }) {
  const { script, 'render-plan': plan } = artifacts;
  if (!plan || (plan.engine && plan.engine !== SHORTS_ENGINE)) return [];
  const video = join(dir, 'out', 'video.mp4');
  const rendered = existsSync(video);
  if (rendered && approvedOrPublished({ ...artifacts, approval }, projectDir, video)) return [];
  const report = readJson(join(dir, 'out', 'engine-report.json'));
  const current = Boolean(script && report && report.sourceSha256 === sourceHash(plan, script, projectDir));
  // Its times hold also when the texts of the video could not be measured.
  const composition = current && rendered ? readJson(join(dir, 'out', COMPOSITION)) : null;
  const known = composition && validators.composition(composition) && composition.videoSha256 === sha256File(video);
  const shots = known ? fromComposition(plan, composition) : fromPlan(plan, current, plan.countUp ?? countUp);

  return shots.flatMap(({ scene, i, j, layer, span, counting, clock }) => {
    let still;
    if (layer.type === 'image') still = layer.move ? [] : without(span, counting);
    else {
      // A shot no longer than the limit is not probed: its last frame cannot be held for longer.
      const from = clock === 'video' && span[1] - span[0] > limit ? frozenFrom(projectDir, layer, span) : undefined;
      still = from === undefined ? [] : without([from, span[1]], counting);
    }
    const what = `scene ${scene.scene}, ${layer.type} ${layer.asset} (render-plan.json: scenes[${i}].layers[${j}])`;
    const todo = layer.type === 'image'
      ? 'show another step or picture there, or give it "move", which needs "fit": "fill", unless it is still on purpose'
      : 'use a longer clip or a lower "speed", or show another picture or clip there, unless it is still on purpose';
    return still.filter(([from, to]) => to - from > limit + 1e-6).map(([from, to]) => {
      const where = clock === 'video' ? `from ${from.toFixed(1)} to ${to.toFixed(1)} s of the video`
        : clock === 'start' ? `from ${from.toFixed(1)} to ${to.toFixed(1)} s of the scene, by its "at"` : `from ${(-from).toFixed(1)} to ${(-to).toFixed(1)} s before the end of the scene, by its "at"`;
      return `${what} ${layer.type === 'image' ? 'stays still' : 'stays still on its last frame'} for ${said(to - from, limit)} s, ${where} (limit ${limit} s): ${todo}`;
    });
  });
}
