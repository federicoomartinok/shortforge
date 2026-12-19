// When each caption chunk of a scene enters. Without word times, a scene's time
// is shared by length; with the pauses of your own recording, only the time
// spoken is shared, and each punctuation mark takes the pause it falls on.
import { chunks } from './draw.mjs';

const NEAR = 1; // how far, in speech seconds, a pause may be from where the text puts it
// An estimate between two close pauses is off by a few tenths of a second. It is
// doubtful this far (speech seconds) from both, or beside a long pause that no
// punctuation explains, which the caption may fall on either side of.
const FAR = 2.5;
const LONG = 0.8;
const MARK = /[.;:!?,]["'\u00BB\u201D)]*$/;
// A digit is said with about three letters.
const weight = (text) => text.replace(/\p{N}/gu, 'xxx').replace(/[^\p{L}]/gu, '').length;

/**
 * Pairs marks with pauses, both in order: as many as fall within NEAR, and among
 * those the closest. Looking at all of them at once keeps a comma from taking
 * the pause of the full stop before it.
 */
function pair(marks, pauses) {
  const better = (a, b) => (a.pairs.length !== b.pairs.length ? a.pairs.length > b.pairs.length : a.off < b.off);
  let row = Array.from({ length: pauses.length + 1 }, () => ({ pairs: [], off: 0 }));
  for (const mark of marks) {
    const next = [row[0]];
    pauses.forEach((pause, j) => {
      let best = better(row[j + 1], next[j]) ? row[j + 1] : next[j];
      const off = Math.abs(pause.said - mark.expected);
      const take = { pairs: [...row[j].pairs, { letters: mark.letters, ...pause }], off: row[j].off + off };
      if (off <= NEAR && better(take, best)) best = take;
      next.push(best);
    });
    row = next;
  }
  return row.at(-1).pairs;
}

/**
 * "starts" are seconds from the start of the scene, one per part. "estimated" is
 * true when some part enters where no pause says it does. "doubtful" is there
 * when one of those may be visibly off, and says why: "far" from any pause, or
 * beside a long "pause" that no punctuation explains.
 */
export function captionTimes(parts, seconds, pauses) {
  if (!pauses) {
    const letters = parts.reduce((sum, p) => sum + p.length, 0);
    let at = 0;
    return { starts: parts.map((p) => { const start = at; at += (seconds * p.length) / letters; return start; }), estimated: parts.length > 1, ...(parts.length > 1 && { doubtful: ['far'] }) };
  }
  const spoken = (time) => pauses.reduce((left, [from, to]) => left - Math.max(0, Math.min(to, time) - from), time);
  // The clock when "said" seconds of speech have passed and the voice goes on.
  const clock = (said) => pauses.reduce((time, [from, to]) => (spoken(from) <= said + 1e-9 ? time + to - from : time), said);
  const total = spoken(seconds);
  const words = parts.join(' ').split(' ');
  const all = words.reduce((sum, word) => sum + weight(word), 0) || 1;
  let letters = 0;
  const marks = words.slice(0, -1).flatMap((word) => {
    letters += weight(word);
    return MARK.test(word) ? [{ letters, expected: (total * letters) / all }] : [];
  });
  const inside = pauses.map(([from, to]) => ({ said: spoken(from), at: to })).filter((p) => p.said > 1e-9 && p.said < total - 1e-9);
  const known = [{ letters: 0, said: 0, at: 0 }, ...pair(marks, inside), { letters: all, said: total, at: seconds }];
  let before = 0;
  let estimated = false;
  const doubts = new Set();
  const starts = parts.map((part, i) => {
    const here = before;
    before += weight(part);
    if (!i) return 0;
    const next = known.findIndex((k) => k.letters >= here);
    if (known[next].letters === here) return known[next].at;
    estimated = true;
    const [from, to] = [known[next - 1], known[next]];
    const said = from.said + ((to.said - from.said) * (here - from.letters)) / (to.letters - from.letters);
    if (Math.min(said - from.said, to.said - said) > FAR) doubts.add('far');
    // The silence that closes the take, a few frames short of its end, is not one.
    if (pauses.some(([start, end]) => end - start >= LONG && spoken(start) > from.said + 1e-9 && spoken(start) < Math.min(to.said - 1e-9, total - 0.15))) doubts.add('pause');
    return clock(said);
  });
  return { starts, estimated, ...(doubts.size && { doubtful: [...doubts] }) };
}

const doubtFor = ({ doubtful }, why) => Boolean(doubtful) && (!why || doubtful.includes(why));

/** How "render" splits a scene's narration for its caption layer. */
export const captionParts = (narration, layer) => chunks(narration, layer.plate === false ? 6 : 7);

/**
 * Scenes of your own recording with a caption whose moment is a doubtful
 * estimate, only those doubtful for "why" when it is given. The other voices
 * time each scene by its take and are not listed.
 */
export function estimatedCaptions(script, plan, why) {
  if (!plan.track) return [];
  const narrations = new Map(script.scenes.map((s) => [s.id, s.narration]));
  return plan.scenes.filter(({ scene, seconds, layers, pauses }) => {
    const layer = layers.find((l) => l.type === 'caption');
    return layer && narrations.has(scene) && doubtFor(captionTimes(captionParts(narrations.get(scene), layer), seconds, pauses), why);
  }).map((s) => s.scene);
}
