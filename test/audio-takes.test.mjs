// Your own recording levelled to the channel's loudness, what "check" says when
// the pauses do not show the changes of scene, and separate takes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkWork } from '../cli/lib/check.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { probe } from '../engine/ffmpeg.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';
import { record, SPEECH, venusProject } from './fixtures/venus.mjs';

const { project, json } = venusProject('sf-takes-');
// Pauses too short to tell a change of scene from one inside a sentence.
const HURRIED = [[0, 3.6], [4.3, 5.9], [6.3, 8.1], [8.35, 12]];

test('separate takes, one per scene, keep their pause of 0.3 s', async () => {
  PROVIDERS.second = { async synthesize() { return { samples: new Float32Array(24000), sampleRate: 24000 }; } };
  await renderItem(project, 'venus-day', { tts: 'second' });
  assert.deepEqual(json('render-plan.json').scenes.map((s) => s.seconds), [1.3, 1.3, 1.3, 1.3]);
});

test('your own recording is levelled to the loudness the channel asks for', async () => {
  const config = join(project, 'shortforge.config.yaml');
  writeFileSync(config, 'audio:\n  lufs: -20\n');
  const { mp4 } = await renderItem(project, 'venus-day', { audio: record(project, 'quiet.wav', SPEECH) });
  const { lufs } = probe(mp4);
  assert.ok(Math.abs(lufs + 20) <= 1, `${lufs} LUFS`);
  assert.deepEqual(checkWork(project).errors, []);
  rmSync(config);
});

test('check says which scene changes are estimates, for lack of clear pauses', async () => {
  const estimates = () => checkWork(project).notes.filter((note) => note.includes('starts at an estimate'));
  await renderItem(project, 'venus-day', { audio: record(project, 'paused.wav', SPEECH) });
  assert.deepEqual(estimates(), []);
  // One pause for three changes: nothing says which change it is.
  await renderItem(project, 'venus-day', { audio: record(project, 'one.wav', [[0, 2.2], [3.2, 12]]) });
  const notes = estimates().join('\n');
  for (const id of ['s2', 's3', 's4']) assert.match(notes, new RegExp(`scene ${id} starts at an estimate: .*inside a word.*new recording`));
  // The pauses are near, but too short to be sure of.
  await renderItem(project, 'venus-day', { audio: record(project, 'hurried.wav', HURRIED) });
  assert.equal(estimates().length, 3);
});
