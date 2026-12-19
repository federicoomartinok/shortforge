// Captions over a recording wait for the voice: pauses are not time spoken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionTimes, estimatedCaptions } from '../engine/captions.mjs';
import { listen, scenePauses } from '../cli/lib/cuts.mjs';

// The last scene of a recording that showed the fault: seconds from its start.
const PARTS = ['¿Qué les pasa?', 'Muchos animales de las', 'profundidades se los comen.', 'Para ellos, la nieve es comida.'];
const PAUSES = [[0, 0.49], [1.33, 1.75], [4.05, 4.31], [5.03, 5.53], [7.6, 8.2]];
const during = (time, [from, to]) => time >= from - 0.01 && time <= to + 0.01;

test('a caption after a full stop enters when the voice comes back', () => {
  const { starts, estimated } = captionTimes(PARTS, 8.2, PAUSES);
  assert.equal(starts[0], 0);
  assert.ok(during(starts[1], [1.33, 1.75]), `${starts}`);
  assert.ok(during(starts[3], [4.05, 4.31]), `by length alone it entered at 6.0: ${starts}`);
  // No pause in the middle of "Muchos animales de las profundidades".
  assert.ok(starts[2] > 1.75 && starts[2] < 4.05, `${starts}`);
  assert.equal(estimated, true);
  assert.equal(captionTimes([PARTS[0], 'Muchos animales de las profundidades se los comen.', PARTS[3]], 8.2, PAUSES).estimated, false);
});

test('without pauses to go by, the time is shared by length, and said to be a guess', () => {
  const { starts, estimated } = captionTimes(['aaaa', 'aaaaaaaaaaaa'], 8);
  assert.deepEqual([starts, estimated], [[0, 2], true]);
  assert.deepEqual(captionTimes(['one'], 8), { starts: [0], estimated: false });
  // A dramatic pause takes no words with it, and no pause at the mark leaves a guess.
  const late = captionTimes(['aaaa', 'aaaa.', 'aaaa'], 9, [[2, 5]]);
  assert.equal(late.estimated, true);
  assert.deepEqual(late.starts.map((t) => Math.round(t * 10) / 10), [0, 5, 7]);
});

test('each scene gets the silences inside it, edges of the take included', () => {
  const rate = 16000;
  const samples = Int16Array.from({ length: rate * 6 }, (_, i) => {
    const time = i / rate;
    return (time >= 1 && time < 2) || (time >= 3 && time < 5) ? 8000 * Math.sin(2 * Math.PI * 220 * time) : 0;
  });
  assert.deepEqual(scenePauses([75, 105], listen(samples, rate), 6, 30), [[[0, 1], [2, 2.5]], [[0, 0.5], [2.5, 3.5]]]);
});

test('only captions of your own recording are listed as estimates', () => {
  const script = { scenes: [{ id: 's1', narration: 'One two three. Four five six.' }] };
  const scene = { scene: 's1', seconds: 4, layers: [{ type: 'caption' }] };
  assert.deepEqual(estimatedCaptions(script, { scenes: [scene] }), []);
  assert.deepEqual(estimatedCaptions(script, { track: 'a.wav', scenes: [scene] }), ['s1']);
  assert.deepEqual(estimatedCaptions(script, { track: 'a.wav', scenes: [{ ...scene, pauses: [[1.8, 2.3]] }] }), []);
});

test('an estimate is listed only when it may be visibly off', () => {
  const caption = (seconds, pauses) => captionTimes(['aaaa', 'aaaa', 'aaaa'], seconds, pauses);
  // Between pauses a few words apart, an estimate is good enough.
  assert.equal(caption(6, []).estimated, true);
  assert.ok(!caption(6, []).doubtful);
  // Far from any pause, or beside a long one no punctuation explains, it is not.
  assert.deepEqual(caption(9, []).doubtful, ['far']);
  assert.deepEqual(caption(7, [[2, 3]]).doubtful, ['pause']);
  assert.ok(!caption(6.5, [[2, 2.5]]).doubtful);
  // The silence at the end of a take, a few frames short of the scene's, is no such pause.
  assert.ok(!caption(5.02, [[4, 5]]).doubtful);
  const script = { scenes: [{ id: 's1', narration: 'One two three. Four five six.' }] };
  const scene = { scene: 's1', seconds: 4, pauses: [], layers: [{ type: 'caption' }] };
  assert.deepEqual(estimatedCaptions(script, { track: 'a.wav', scenes: [scene] }), []);
  // Each reason is listed apart, so that "check" can say the right one.
  const long = { track: 'a.wav', scenes: [{ ...scene, seconds: 12 }] };
  assert.deepEqual([estimatedCaptions(script, long, 'far'), estimatedCaptions(script, long, 'pause')], [['s1'], []]);
});
