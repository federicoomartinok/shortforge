// Where a recording pauses, and where its scenes change. Plain arithmetic on the
// samples: no model and no dependency.
const WINDOW = 0.01; // seconds per level reading
const SHORTEST = 0.15; // shorter gaps are the closures inside words
const BELOW = 30; // dB under the voice that counts as quiet
const FLOOR = -60; // dBFS: a recording this faint has no voice to compare with
const REACH = 1.5; // how far a scene change moves to find a pause, in seconds
// A recording tells its scene changes when the pauses between scenes stand apart
// from the ones inside them and fall where the text says. All in seconds.
const CLEAR = 0.8; // the shortest pause taken for a change of scene
const OTHER = 0.85; // any other pause stays under this...
const APART = 1.25; // ...and the shortest change is this many times longer
const OFF = 1; // how far, in speech, a change may be from where the letters put it
const HURRIED = 0.5; // a shorter pause than this is taken for one inside a sentence
const BETTER = 0.25; // how much closer such a pause must be to doubt the choice
const CLEARLY = 1.5; // a pause this close to the change must be this many times shorter

/**
 * The pauses between speech, as { start, end } in seconds, and when the voice
 * starts and ends.
 */
export function listen(samples, rate) {
  const size = Math.round(rate * WINDOW);
  const levels = [];
  for (let at = 0; at < samples.length; at += size) {
    const end = Math.min(at + size, samples.length);
    let sum = 0;
    for (let i = at; i < end; i += 1) sum += (samples[i] / 32768) ** 2;
    levels.push(10 * Math.log10(sum / (end - at) || 1e-12));
  }
  // The voice is taken from the loud readings, so a clap does not set it.
  const voice = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)];
  if (!(voice > FLOOR)) return { quiet: [], start: 0, end: samples.length / rate };
  const loud = (level) => level >= voice - BELOW;
  const found = [];
  let from = null;
  levels.forEach((level, i) => {
    if (level < voice - BELOW) from ??= i;
    else if (from !== null) {
      // Quiet before the first word is not a pause, nor is quiet after the last.
      if (from > 0 && (i - from) * WINDOW >= SHORTEST - 1e-9) found.push({ start: from * WINDOW, end: i * WINDOW });
      from = null;
    }
  });
  return { quiet: found, start: levels.findIndex(loud) * WINDOW, end: (levels.findLastIndex(loud) + 1) * WINDOW };
}

/**
 * The middle of the pause at each scene change, or null when the recording does
 * not say which pauses those are. It does when they are the longest, one per
 * change, and each falls where the share of letters puts it in the speech. Pauses
 * alone cannot tell: a long one inside a sentence and a short one between two
 * scenes keep the count right.
 */
function clearChanges(script, { quiet, start, end }) {
  const count = script.scenes.length - 1;
  const length = (q) => q.end - q.start;
  const byLength = [...quiet].sort((a, b) => length(b) - length(a));
  if (byLength.length < count) return null;
  if (!count) return [];
  const chosen = byLength.slice(0, count).sort((a, b) => a.start - b.start);
  const rest = byLength.slice(count);
  const shortest = length(byLength[count - 1]);
  if (shortest < CLEAR - 1e-9 || (rest[0] && (length(rest[0]) >= OTHER || length(rest[0]) * APART > shortest))) return null;
  // Time spoken before a moment: the clock without the silences.
  const spoken = (time) => quiet.reduce((left, q) => left - Math.max(0, Math.min(q.end, time) - q.start), time - start);
  // A digit is said with about three letters.
  const letters = script.scenes.map((s) => s.narration.replace(/\p{N}/gu, 'xxx').replace(/[^\p{L}]/gu, '').length);
  const all = letters.reduce((a, b) => a + b, 0);
  let before = 0;
  const fits = chosen.every((pause, i) => {
    const expected = spoken(end) * (before += letters[i]) / all;
    const off = Math.abs(spoken(pause.start) - expected);
    // A pause left out competes for this change if it is close to it too, and
    // either fits better or is not clearly shorter. The further off the chosen
    // one is, the less the pace can be trusted, so the further one competes.
    return off <= OFF && !rest.some((q) => {
      const other = Math.abs(spoken(q.start) - expected);
      return length(q) >= HURRIED && other <= OFF + off && (other + BETTER < off || length(pause) <= length(q) * CLEARLY);
    });
  });
  return fits ? chosen.map((q) => (q.start + q.end) / 2) : null;
}

/**
 * The silences inside each scene, in seconds from its start: what the captions
 * are timed around. Before the voice starts and after it ends counts too.
 */
export function scenePauses(frames, { quiet, start, end }, total, fps) {
  const silent = [{ start: 0, end: start }, ...quiet, { start: end, end: total }];
  let first = 0;
  return frames.map((count) => {
    const [from, to] = [first / fps, (first + count) / fps];
    first += count;
    const round = (t) => Math.round(t * 1000) / 1000;
    return silent
      .map((q) => [round(Math.max(q.start, from) - from), round(Math.min(q.end, to) - from)])
      .filter(([a, b]) => b > a);
  });
}

/**
 * The frames of each scene over one take of "total" seconds. Clear pauses give
 * the changes. Without them a change goes to the nearest pause, or stays where
 * the share of words puts it, and every scene that starts at one is "estimated":
 * nobody knows that pause is the right one. The changes are rounded to frames as
 * moments from the start, so no error adds up.
 */
export function sceneFrames(script, heard, total, fps) {
  const words = script.scenes.map((s) => Math.max(1, s.narration.split(/\s+/).filter(Boolean).length));
  const all = words.reduce((a, b) => a + b, 0);
  let count = 0;
  const estimates = words.map((n) => total * (count += n) / all);
  const middles = heard.quiet.map((q) => (q.start + q.end) / 2);
  const clear = clearChanges(script, heard);
  const cuts = [0];
  const estimated = [false];
  let previous = 0;
  for (let i = 0; i < words.length - 1; i += 1) {
    const at = estimates[i];
    const [near] = middles
      .filter((m) => Math.abs(m - at) <= REACH && m > previous && m < estimates[i + 1])
      .sort((a, b) => Math.abs(a - at) - Math.abs(b - at));
    previous = clear?.[i] ?? near ?? at;
    estimated.push(!clear);
    cuts.push(Math.max(cuts[i] + 1, Math.round(previous * fps)));
  }
  // Only the end is stretched, to the next whole frame.
  cuts.push(Math.max(cuts.at(-1) + 1, Math.ceil(total * fps - 1e-6)));
  return words.map((_, i) => ({ frames: cuts[i + 1] - cuts[i], estimated: estimated[i] }));
}
