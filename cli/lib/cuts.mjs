// Where a recording pauses, and which pauses the scenes and sentences rest on.
// Plain arithmetic on the samples: no model and no dependency.
import { sentences } from '../../engine/draw.mjs';

const WINDOW = 0.01; // seconds per level reading
const SHORTEST = 0.15; // shorter gaps are the closures inside words
const BELOW = 30; // dB under the voice that counts as quiet
const FLOOR = -60; // dBFS: a recording this faint has no voice to compare with
const REACH = 1.5; // how far a scene change moves to find a pause, in seconds

/** The pauses between speech, as { start, end } in seconds. */
export function silences(samples, rate) {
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
  if (!(voice > FLOOR)) return [];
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
  return found;
}

/**
 * One { from, to } in frames per scene. A change goes to the nearest pause, or
 * stays where the share of words puts it. "sentenceEnds" (seconds into the
 * scene) is given when the pauses match the sentences, "estimated" when not.
 */
export function sceneCuts(script, quiet, total, fps) {
  const words = script.scenes.map((s) => Math.max(1, s.narration.split(/\s+/).filter(Boolean).length));
  const all = words.reduce((a, b) => a + b, 0);
  let count = 0;
  const estimates = words.map((n) => total * (count += n) / all);
  const middles = quiet.map((q) => (q.start + q.end) / 2);
  const cuts = [0];
  let previous = 0;
  for (let i = 0; i < words.length - 1; i += 1) {
    const at = estimates[i];
    const [near] = middles
      .filter((m) => Math.abs(m - at) <= REACH && m > previous && m < estimates[i + 1])
      .sort((a, b) => Math.abs(a - at) - Math.abs(b - at));
    previous = near ?? at;
    cuts.push(Math.max(cuts[i] + 1, Math.round(previous * fps)));
  }
  cuts.push(Math.max(cuts.at(-1) + 1, Math.ceil(total * fps - 1e-6)));
  return script.scenes.map((scene, i) => {
    const [from, to] = [cuts[i], cuts[i + 1]];
    const needed = sentences(scene.narration).length - 1;
    // Pauses wholly inside the scene: the one a change rests on is not counted.
    const inside = quiet.filter((q) => q.start > from / fps && q.end < to / fps);
    if (!needed) return { from, to };
    if (inside.length !== needed) return { from, to, estimated: true };
    return { from, to, sentenceEnds: inside.map((q) => Math.round(((q.start + q.end) / 2 - from / fps) * 1000) / 1000) };
  });
}
