// What "approve" asks of a rendered video, and what "check" stops asking for once
// a video is approved or published.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';
import { sheetChecks } from './fixtures/blind-qa.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { actionKey } from '../cli/lib/external.mjs';
import { publishPacket } from '../cli/lib/publish-assist.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { ffmpeg } from '../engine/ffmpeg.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';
import { venusProject } from './fixtures/venus.mjs';

const { project, item, json, save } = venusProject('sf-approve-');
const sha256 = (path) => createHash('sha256').update(readFileSync(join(item, path))).digest('hex');
const check = () => checkWork(project, { id: 'venus-day' });
const colorNotes = () => check().notes.filter((note) => note.includes('color mark'));

PROVIDERS.tone = {
  async synthesize() {
    const samples = Float32Array.from({ length: 24000 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 440 * i) / 24000));
    return { samples, sampleRate: 24000 };
  },
};

let seconds;
before(async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  seconds = json('render-plan.json').scenes.reduce((sum, s) => sum + s.seconds, 0);
});

test('approve refuses without a passing blind QA of this video, and writes nothing', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  for (const file of ['approval.json', 'qa-report.json']) rmSync(join(item, file), { force: true });
  const passed = { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...sheetChecks(item)] };
  const run = () => approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] });
  const refused = (message) => {
    assert.throws(run, message);
    assert.equal(existsSync(join(item, 'approval.json')), false);
  };
  refused(/no blind review yet[\s\S]*run the blind QA of "venus-day"/);
  save('qa-report.json', { ...passed, verdict: 'fail', checks: [{ question: 'q', answer: 'no', evidence: 'e', blocking: true, unit: 'render' }] });
  refused(/did not pass/);
  // A "pass" that carries a blocking "no" did not pass either.
  save('qa-report.json', { ...passed, checks: [{ question: 'q', answer: 'no', evidence: 'e', blocking: true, unit: 'render' }] });
  refused(/did not pass/);
  save('qa-report.json', { ...passed, videoSha256: '0'.repeat(64) });
  refused(/another video/);
  save('qa-report.json', { ...passed, id: 'glass-rain' });
  refused(/no blind review yet/);
  // A report that cannot be used is named as such, with what is wrong in it.
  save('qa-report.json', { ...passed, extra: true });
  refused(/qa-report\.json is not valid \(.*additional properties "extra"/);
  writeFileSync(join(item, 'qa-report.json'), '{ broken');
  refused(/qa-report\.json is not valid \(.*JSON/);
  save('qa-report.json', passed);
  assert.ok(existsSync(run()));
  rmSync(join(item, 'approval.json'));
});

test('a new render asks the review for its sheet, and a "no" with the built-in engine is said, not refused', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  for (const file of ['approval.json', 'qa-report.json']) rmSync(join(item, file), { force: true });
  const video = () => JSON.parse(readFileSync(join(prepareQa(project, 'venus-day', { warn: (text) => warnings.push(text) }), 'video.json'), 'utf8'));
  const warnings = [];
  const marked = video();
  assert.equal(marked.sheetFrames, JSON.parse(readFileSync(join(item, 'out', 'sheet.json'), 'utf8')).frames);
  assert.match(marked.sheetMarks.centerLine, /center of the video/);
  assert.deepEqual(warnings, []);
  const report = (checks) => ({ id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...checks] });
  const approveIt = () => approve(project, 'venus-day', { by: 'test', platforms: ['youtube'], warn: (text) => warnings.push(text) });
  save('qa-report.json', report([]));
  assert.throws(approveIt, /leaves questions of the sheet unanswered/);
  save('qa-report.json', report(sheetChecks(item, 'no')));
  assert.ok(existsSync(approveIt()));
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /^NOTE: blind review: texts off center in frames 1-\d+ \(a note/);
  rmSync(join(item, 'approval.json'));
  // A sheet from an earlier version: said, and nothing more is asked of its review.
  warnings.length = 0;
  const record = readFileSync(join(item, 'out', 'sheet.json'));
  rmSync(join(item, 'out', 'sheet.json'));
  rmSync(join(item, 'approval.json'), { force: true });
  assert.match(check().notes.join('\n'), /no out\/sheet\.json.*run "shortforge render venus-day"/);
  const old = video();
  assert.match(warnings[0], /no center line.*shortforge render/);
  assert.match(old.sheetNote, /no center line/);
  assert.equal(old.sheetMarks, undefined);
  save('qa-report.json', report([]));
  assert.ok(existsSync(approveIt()));
  rmSync(join(item, 'approval.json'));
  writeFileSync(join(item, 'out', 'sheet.json'), record);
});

test('approve warns, without refusing, when the review says it was not blind', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  const report = { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...sheetChecks(item)] };
  for (const [blind, said] of [[false, 1], [true, 0], [undefined, 0]]) {
    save('qa-report.json', { ...report, blind });
    const warnings = [];
    assert.ok(existsSync(approve(project, 'venus-day', { by: 'test', platforms: ['youtube'], warn: (text) => warnings.push(text) })));
    assert.equal(warnings.length, said, String(blind));
    if (said) assert.match(warnings[0], /review was not blind/);
    rmSync(join(item, 'approval.json'));
  }
});

test('approve says when the video will go public by itself, and only then', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  save('qa-report.json', { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...sheetChecks(item)] });
  const policy = join(project, 'channel', 'policy.yaml');
  const before = existsSync(policy) ? readFileSync(policy) : null;
  const now = new Date('2027-01-31T00:00:00Z');
  const at = '2027-01-31T18:00:00-03:00';
  const said = (post, { platforms = ['youtube'], auto = false } = {}) => {
    save('publish-plan.json', { id: 'venus-day', posts: [{ platform: 'youtube', title: 'Venus', visibility: 'public', scheduledAt: at, ...post }] });
    writeFileSync(policy, auto ? 'networks:\n  youtube:\n    publish: auto\n' : 'networks: {}\n');
    const lines = [];
    approve(project, 'venus-day', { by: 'test', platforms, now, say: (line) => lines.push(line) });
    rmSync(join(item, 'approval.json'));
    return lines;
  };
  try {
    const [line, ...more] = said({});
    assert.equal(more.length, 0);
    assert.match(line, /^PUBLIC BY ITSELF: youtube will make this video public at 2027-01-31T18:00:00-03:00 \(2027-01-31T21:00:00\.000Z UTC\)/);
    assert.equal(said({}, { platforms: ['youtube', 'tiktok'] }).length, 1);
    assert.deepEqual(said({ visibility: 'private' }), []);
    assert.deepEqual(said({ visibility: 'unlisted' }), []);
    assert.deepEqual(said({ scheduledAt: undefined }), []);
    assert.deepEqual(said({ scheduledAt: '2027-01-30T18:00:00Z' }), [], 'a time that has passed');
    assert.deepEqual(said({ scheduledAt: '2027-01-31T00:00:30Z' }), [], 'too close: the upload stays private');
    assert.deepEqual(said({ platform: 'tiktok' }, { platforms: ['tiktok'] }), [], 'no connector releases it');
    // Refused before there is anything to announce.
    assert.throws(() => said({}, { platforms: ['tiktok'] }), /public, but not a platform the human approved/);
    // "auto" keeps it private, and the approval is read again once "auto" goes.
    const [later, ...rest] = said({}, { auto: true });
    assert.equal(rest.length, 0);
    assert.match(later, /^PUBLIC BY ITSELF only if channel\/policy\.yaml goes back to "approve" .*2027-01-31T21:00:00\.000Z UTC/);
    assert.deepEqual(said({ visibility: 'private' }, { auto: true }), []);

    // The same line reaches whoever runs the command.
    save('publish-plan.json', { id: 'venus-day', posts: [{ platform: 'youtube', title: 'Venus', visibility: 'public', scheduledAt: '2099-01-31T18:00:00Z' }] });
    writeFileSync(policy, 'networks: {}\n');
    const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [cli, 'approve', 'venus-day', '--by', 'test', '--dir', project], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout.trim().split('\n').at(-1), /^PUBLIC BY ITSELF: youtube .*2099-01-31T18:00:00\.000Z UTC/);
  } finally {
    rmSync(join(item, 'approval.json'), { force: true });
    rmSync(join(item, 'publish-plan.json'), { force: true });
    if (before) writeFileSync(policy, before);
    else rmSync(policy, { force: true });
  }
});

test('the YouTube label is still to be set, without saying the video is realistic', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  save('publish-plan.json', { id: 'venus-day', posts: [{ platform: 'youtube', title: 'Venus', visibility: 'private' }] });
  prepareQa(project, 'venus-day');
  save('qa-report.json', { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...sheetChecks(item)] });
  approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] });
  const { aiLabel } = publishPacket(project, 'venus-day', 'youtube');
  assert.match(aiLabel, /"Altered content", answer Yes/);
  assert.doesNotMatch(aiLabel, /realistic/i);
});

test('an approved or published video is not asked to render again for its color marks', () => {
  // Exactly the encoding the engine used until it marked its videos: RGBA in, nothing marked.
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30,format=rgba', '-f', 'lavfi', '-i', 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(seconds), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
  for (const file of ['approval.json', 'qa-report.json']) rmSync(join(item, file), { force: true });
  // Nothing has decided this video is good, so the check asks for a new render.
  assert.deepEqual(check().errors, []);
  assert.match(colorNotes().join(), /no color mark for .*render again/);
  // The blind QA passes and the human approves this exact video.
  const sha = sha256('out/video.mp4');
  save('qa-report.json', { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha, verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...sheetChecks(item)] });
  approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] });
  assert.deepEqual(check().errors, []);
  assert.match(colorNotes().join(), /no color mark for/);
  assert.doesNotMatch(colorNotes().join(), /render again/);
  // Published by the policy, with no approval of its own: the network has it.
  rmSync(join(item, 'approval.json'));
  writeFileSync(join(project, 'channel', 'policy.yaml'), 'networks:\n  youtube:\n    publish: auto\n');
  const at = '2026-01-01T10:00:00.000Z';
  const key = actionKey({ id: 'venus-day', videoSha256: sha, network: 'youtube' });
  save('publication.json', { id: 'venus-day', results: [{ platform: 'youtube', status: 'published', at, videoSha256: sha, key, state: 'confirmed' }] });
  writeFileSync(join(item, 'actions.log'), `${JSON.stringify({ at, who: 'policy:auto', action: 'publish', network: 'youtube', id: 'venus-day', key, videoSha256: sha, state: 'confirmed' })}\n`);
  assert.deepEqual(check().errors, []);
  assert.match(colorNotes().join(), /no color mark for/);
  assert.doesNotMatch(colorNotes().join(), /render again/);
  for (const file of ['publication.json', 'actions.log']) rmSync(join(item, file), { force: true });
  rmSync(join(project, 'channel', 'policy.yaml'), { force: true });
});

test('an upload that ended unknown is not asked to render again for its color marks', () => {
  // Exactly the encoding the engine used until it marked its videos: RGBA in, nothing marked.
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30,format=rgba', '-f', 'lavfi', '-i', 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(seconds), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
  for (const file of ['approval.json', 'qa-report.json']) rmSync(join(item, file), { force: true });
  writeFileSync(join(project, 'channel', 'policy.yaml'), 'networks:\n  youtube:\n    publish: auto\n');
  // The policy sent it, but the answer never came: it may be on the network.
  const sha = sha256('out/video.mp4');
  const at = '2026-01-01T10:00:00.000Z';
  const key = actionKey({ id: 'venus-day', videoSha256: sha, network: 'youtube' });
  save('publication.json', { id: 'venus-day', results: [{ platform: 'youtube', status: 'unknown', at, videoSha256: sha, key, state: 'unknown' }] });
  writeFileSync(join(item, 'actions.log'), `${JSON.stringify({ at, who: 'policy:auto', action: 'publish', network: 'youtube', id: 'venus-day', key, videoSha256: sha, state: 'unknown' })}\n`);
  assert.deepEqual(check().errors, []);
  assert.match(colorNotes().join(), /no color mark for/);
  assert.doesNotMatch(colorNotes().join(), /render again/);
  for (const file of ['publication.json', 'actions.log']) rmSync(join(item, file), { force: true });
  rmSync(join(project, 'channel', 'policy.yaml'), { force: true });
});

test('an upload cut off before its result was saved is not asked to render again for its color marks', () => {
  // Exactly the encoding the engine used until it marked its videos: RGBA in, nothing marked.
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30,format=rgba', '-f', 'lavfi', '-i', 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(seconds), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
  for (const file of ['approval.json', 'qa-report.json', 'publication.json']) rmSync(join(item, file), { force: true });
  const sha = sha256('out/video.mp4');
  const key = actionKey({ id: 'venus-day', videoSha256: sha, network: 'youtube' });
  // The log is all there is: the process died before publication.json was written.
  const logged = (...states) => writeFileSync(join(item, 'actions.log'), states.map((state, i) => `${JSON.stringify({
    at: `2026-01-01T10:00:0${i}.000Z`, who: 'policy:auto', action: 'publish', network: 'youtube', id: 'venus-day', key, videoSha256: sha, state,
  })}\n`).join(''));
  for (const states of [['planned', 'submitted'], ['planned', 'submitted', 'confirmed']]) {
    logged(...states);
    assert.deepEqual(check().errors, []);
    assert.match(colorNotes().join(), /no color mark for/);
    assert.doesNotMatch(colorNotes().join(), /render again/, states.join());
  }
  // Nothing was sent, or the network refused it: a new render changes nothing out there.
  for (const states of [['planned'], ['planned', 'submitted', 'failed']]) {
    logged(...states);
    assert.match(colorNotes().join(), /render again/, states.join());
  }
  rmSync(join(item, 'actions.log'));
});

test('an upload noted from the browser is not asked to render again for its color marks', () => {
  // Exactly the encoding the engine used until it marked its videos: RGBA in, nothing marked.
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=red:s=1080x1920:r=30,format=rgba', '-f', 'lavfi', '-i', 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(seconds), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
  for (const file of ['approval.json', 'qa-report.json', 'publication.json']) rmSync(join(item, file), { force: true });
  const sha = sha256('out/video.mp4');
  // As "publish-log" writes them: no key, and nothing in publication.json.
  const logged = (...states) => writeFileSync(join(item, 'actions.log'), states.map((state, i) => `${JSON.stringify({
    at: `2026-01-01T10:00:0${i}.000Z`, who: 'assist:browser', action: 'browser-publish', network: 'youtube', id: 'venus-day', state, result: state, videoSha256: sha,
  })}\n`).join(''));
  for (const states of [['submitted'], ['scheduled'], ['confirmed'], ['unknown'], ['confirmed', 'failed']]) {
    logged(...states);
    assert.match(colorNotes().join(), /no color mark for/);
    assert.doesNotMatch(colorNotes().join(), /render again/, states.join());
  }
  for (const states of [['failed'], ['submitted', 'failed']]) {
    logged(...states);
    assert.match(colorNotes().join(), /render again/, states.join());
  }
  rmSync(join(item, 'actions.log'));
});
