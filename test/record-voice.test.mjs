// The walkthrough in docs/voice.md, run as it is written: a phone recording of
// the demo script can be approved, and the silent draft cannot.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeWav } from '../engine/audio.mjs';
import { ffmpeg } from '../engine/ffmpeg.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = (...path) => readFileSync(join(repo, ...path), 'utf8').replace(/\r\n/g, '\n');
const section = read('docs', 'voice.md').split('\n## Record yourself with your phone\n')[1]?.split('\n## ')[0] ?? '';
const blocks = [...section.matchAll(/```sh\n([\s\S]*?)```/g)].map((match) => match[1]);
const temp = mkdtempSync(join(tmpdir(), 'sf-record-'));
after(() => rmSync(temp, { recursive: true, force: true }));

test('the lines to read are the demo script', () => {
  const script = JSON.parse(read('examples', 'demo-channel', 'work', 'glass-rain', 'script.json'));
  const lines = [...section.matchAll(/^\d\. (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(lines, script.scenes.map((scene) => scene.narration));
});

test('the commands as written render an .m4a recording and approve it, not the silent draft', {
  skip: process.platform === 'win32' && 'runs the written commands in a POSIX shell, with FFmpeg',
}, () => {
  // The "shortforge folder" of the guide, with "shortforge" on the PATH as "npm link" leaves it.
  const home = join(temp, 'shortforge');
  cpSync(join(repo, 'examples', 'demo-channel'), join(home, 'examples', 'demo-channel'), {
    recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path),
  });
  const bin = join(temp, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'shortforge'), `#!/bin/sh\nexec "${process.execPath}" "${join(repo, 'cli', 'index.mjs')}" "$@"\n`);
  chmodSync(join(bin, 'shortforge'), 0o755);
  const run = (commands) => spawnSync('sh', ['-e', '-c', commands], {
    cwd: home, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
  });

  // Four bursts of voice-like sound with a second of quiet between them, as a phone saves it.
  const rate = 48000;
  const spoken = [[0, 4], [5, 7], [8, 10], [11, 13]];
  const samples = Float32Array.from({ length: rate * 13 }, (_, i) => {
    const time = i / rate;
    return spoken.some(([start, end]) => time >= start && time < end) ? 0.3 * Math.sin(2 * Math.PI * 220 * time) : 0;
  });
  writeWav(join(temp, 'take.wav'), samples, rate);
  assert.equal(blocks.length, 4, 'copy, render, approve, and the silent draft');
  const [copy, make, approve, silent] = blocks;
  const copied = run(copy);
  assert.equal(copied.status, 0, copied.stdout + copied.stderr);
  ffmpeg(['-y', '-i', join(temp, 'take.wav'), '-c:a', 'aac', join(temp, 'voice-try', 'my-voice.m4a')]);
  const made = run(make);
  assert.equal(made.status, 0, made.stdout + made.stderr);
  const item = join(temp, 'voice-try', 'work', 'glass-rain');
  assert.deepEqual(JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8')).voice, { provider: 'file', name: 'my-voice.m4a' });
  const approved = run(approve);
  assert.equal(approved.status, 0, approved.stdout + approved.stderr);
  assert.ok(existsSync(join(item, 'approval.json')));

  const refused = run(silent);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /a silent draft cannot be approved: render with a real voice/);
  assert.ok(existsSync(join(temp, 'silent-try', 'work', 'glass-rain', 'out', 'video.mp4')), 'the silent draft itself is made');
  const still = run('shortforge check --dir ../voice-try');
  assert.equal(still.status, 0, `the approved copy still passes check: ${still.stdout}${still.stderr}`);
});
