// The walkthrough in docs/voice.md, run as it is written: a phone recording of
// the demo script can be approved, and the silent draft cannot.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeWav } from '../engine/audio.mjs';
import { ffmpeg } from '../engine/ffmpeg.mjs';
import { passBlindQa } from './fixtures/blind-qa.mjs';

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

// The lines are typed as written: in PowerShell on Windows, in a POSIX shell elsewhere.
const windows = process.platform === 'win32';
test(`the commands as written render an .m4a recording and approve it, not the silent draft (${windows ? 'PowerShell' : 'sh'})`, async () => {
  // The "shortforge folder" of the guide, with "shortforge" on the PATH as "npm link" leaves it.
  const home = join(temp, 'shortforge');
  cpSync(join(repo, 'examples', 'demo-channel'), join(home, 'examples', 'demo-channel'), {
    recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path),
  });
  const bin = join(temp, 'bin');
  mkdirSync(bin);
  const cli = join(repo, 'cli', 'index.mjs');
  if (windows) writeFileSync(join(bin, 'shortforge.cmd'), `@"${process.execPath}" "${cli}" %*\r\n`);
  else {
    writeFileSync(join(bin, 'shortforge'), `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`);
    chmodSync(join(bin, 'shortforge'), 0o755);
  }
  // Windows names the variable "Path": a second "PATH" would not replace it.
  const env = { ...process.env };
  const path = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  env[path] = `${bin}${delimiter}${env[path]}`;
  let scripts = 0;
  const run = (commands) => {
    let program = 'sh';
    let args = ['-e', '-c', commands];
    if (windows) {
      // Windows PowerShell, as Windows ships it, stopping at the first line that fails.
      const script = join(temp, `lines-${scripts += 1}.ps1`);
      writeFileSync(script, commands.trim().split('\n').map((line) => `${line}\nif (-not $?) { exit 1 }`).join('\n'));
      program = 'powershell';
      args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script];
    }
    return new Promise((resolve, reject) => {
      const child = spawn(program, args, { cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
      child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
  };

  // Four bursts of voice-like sound with half a second of quiet between them, as a phone saves it.
  const rate = 48000;
  const spoken = [[0, 2], [2.5, 3.5], [4, 5], [5.5, 6.5]];
  const samples = Float32Array.from({ length: rate * spoken.at(-1)[1] }, (_, i) => {
    const time = i / rate;
    return spoken.some(([start, end]) => time >= start && time < end) ? 0.3 * Math.sin(2 * Math.PI * 220 * time) : 0;
  });
  writeWav(join(temp, 'take.wav'), samples, rate);
  assert.equal(blocks.length, 4, 'copy, render, approve, and the silent draft');
  const [copy, make, approve, silent] = blocks;
  // The silent draft lives in a copy of its own, so it is made while the voiced
  // video renders: two renders, the slow part, at once. Its last line, the
  // refused approval, still runs after the voiced one is approved.
  const draftLines = silent.trim().split('\n');
  assert.equal(draftLines.length, 4, 'project, demo video, render and the refused approve');
  const copied = await run(copy);
  assert.equal(copied.status, 0, copied.stdout + copied.stderr);
  // What the guide makes is a project: "doctor" accepts it, and the AI tool finds its skills there.
  const doctor = await run('shortforge doctor --dir ../voice-try');
  assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr);
  assert.match(doctor.stdout, /installation: ready/);
  ffmpeg(['-y', '-i', join(temp, 'take.wav'), '-c:a', 'aac', join(temp, 'voice-try', 'my-voice.m4a')]);
  const [made, drafted] = await Promise.all([run(make), run(draftLines.slice(0, -1).join('\n'))]);
  assert.equal(made.status, 0, made.stdout + made.stderr);
  const item = join(temp, 'voice-try', 'work', 'glass-rain');
  assert.deepEqual(JSON.parse(readFileSync(join(item, 'render-plan.json'), 'utf8')).voice, { provider: 'file', name: 'my-voice.m4a' });
  // Step 4 asks the AI tool for the blind QA: its report is what approve needs.
  const unreviewed = await run(approve);
  assert.notEqual(unreviewed.status, 0);
  assert.match(unreviewed.stdout + unreviewed.stderr, /no blind review yet/);
  passBlindQa(join(temp, 'voice-try'), 'glass-rain');
  const approved = await run(approve);
  assert.equal(approved.status, 0, approved.stdout + approved.stderr);
  assert.ok(existsSync(join(item, 'approval.json')));

  assert.equal(drafted.status, 0, drafted.stdout + drafted.stderr);
  const refused = await run(draftLines.at(-1));
  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /a silent draft cannot be approved: render with a real voice/);
  assert.ok(existsSync(join(temp, 'silent-try', 'work', 'glass-rain', 'out', 'video.mp4')), 'the silent draft itself is made');
  const still = await run('shortforge check --dir ../voice-try');
  assert.equal(still.status, 0, `the approved copy still passes check: ${still.stdout}${still.stderr}`);
});
