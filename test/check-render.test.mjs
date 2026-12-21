// What "check" rejects in a rendered video, and the loudness a channel asks for.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { actionKey } from '../cli/lib/external.mjs';
import { loadPlatform } from '../cli/lib/platforms.mjs';
import { publishPacket } from '../cli/lib/publish-assist.mjs';
import { prepareQa } from '../cli/lib/qa.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { loadLoudness } from '../cli/lib/source.mjs';
import { ffmpeg, probe } from '../engine/ffmpeg.mjs';
import { PROVIDERS } from '../providers/tts/index.mjs';

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'sf-reject-'));
cpSync(example, project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
const item = join(project, 'work', 'venus-day');
const json = (path) => JSON.parse(readFileSync(join(item, path), 'utf8'));
const save = (path, data) => writeFileSync(join(item, path), JSON.stringify(data));
const config = (text) => writeFileSync(join(project, 'shortforge.config.yaml'), text);
const sha256 = (path) => createHash('sha256').update(readFileSync(join(item, path))).digest('hex');
const check = () => checkWork(project, { id: 'venus-day' });
after(() => rmSync(project, { recursive: true, force: true }));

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

// Puts another file in place of the render, with the text boxes tied to it, so
// that "check" rejects it for what it is and not for being another video.
function video({ size = '1080x1920', fps = 30, length = seconds, sound = 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000', marks } = {}) {
  const audio = sound ? ['-f', 'lavfi', '-i', `${sound}`, '-c:a', 'aac', '-t', String(length)] : [];
  ffmpeg(['-y', '-f', 'lavfi', '-i', `color=black:s=${size}:r=${fps}`, ...audio,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ...(marks ? ['-vf', `setparams=${marks}`] : []), '-t', String(length), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
}
const only = (pattern) => {
  const { errors } = check();
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], pattern);
};

test('the stand-in video passes, so each case below fails for its own reason', () => {
  video();
  assert.deepEqual(check().errors, []);
});

// The stand-in encodes as the engine does, or with the marks a case asks for.
const MARKS = 'range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';
const colorNotes = () => check().notes.filter((note) => note.includes('color mark'));

test('a video with the four color marks passes with no word about color', () => {
  video({ marks: MARKS });
  assert.deepEqual(check().errors, []);
  assert.deepEqual(colorNotes(), []);
});

test('a video rendered before the marks only warns, so it is not locked', () => {
  // Exactly the encoding the engine used until now: RGBA in, nothing marked.
  ffmpeg(['-y', '-f', 'lavfi', '-i', `color=red:s=1080x1920:r=30,format=rgba`, '-f', 'lavfi', '-i', 'aevalsrc=0.282*sin(2*PI*1000*t):s=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(seconds), join(item, 'out', 'video.mp4')]);
  save('out/textBoxes.json', { ...json('out/textBoxes.json'), videoSha256: sha256('out/video.mp4') });
  assert.deepEqual(check().errors, []);
  const [note, ...others] = colorNotes();
  assert.equal(others.length, 0);
  assert.match(note, /no color mark for .*matrix, primaries, transfer.*render again/);
});

test('a video marked in part warns about what is missing', () => {
  video({ marks: 'range=tv:colorspace=bt709' });
  assert.deepEqual(check().errors, []);
  assert.match(colorNotes().join(), /no color mark for primaries, transfer,/);
});

test('a wrong color mark is rejected', () => {
  for (const [from, to, said] of [
    ['range=tv', 'range=pc', /color is marked range pc, expected range tv/],
    ['colorspace=bt709', 'colorspace=smpte170m', /color is marked matrix smpte170m, expected matrix bt709/],
    ['color_primaries=bt709', 'color_primaries=bt470bg', /color is marked primaries bt470bg, expected primaries bt709/],
    ['color_trc=bt709', 'color_trc=smpte170m', /color is marked transfer smpte170m, expected transfer bt709/],
  ]) {
    video({ marks: MARKS.replace(from, to) });
    only(said);
  }
});

test('a wrong resolution is rejected', () => {
  video({ size: '720x1280' });
  only(/out\/video\.mp4: resolution is 720x1280, expected 1080x1920/);
});

test('a frame rate other than the plan is rejected', () => {
  video({ fps: 25 });
  only(/out\/video\.mp4: frame rate is 25 fps, the plan says 30/);
});

test('a duration outside what the platform takes is rejected', () => {
  const folder = join(project, 'channel', 'platforms');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'youtube-shorts.json'), JSON.stringify({ ...loadPlatform(project, 'youtube-shorts'), seconds: { min: 3, max: 4 } }));
  video();
  only(/out\/video\.mp4: duration [\d.]+s is outside 3-4s/);
  rmSync(folder, { recursive: true });
});

test('a duration other than the plan is rejected', () => {
  video({ length: seconds + 2 });
  only(/out\/video\.mp4: duration [\d.]+s does not match the plan/);
});

test('a video with no audio stream is rejected', () => {
  video({ sound: null });
  only(/out\/video\.mp4: loudness: there is no audio stream/);
});

test('a silent audio stream under a real voice is rejected for its loudness', () => {
  video({ sound: 'anullsrc=r=48000:cl=mono' });
  only(/out\/video\.mp4: loudness is \S+ LUFS, expected -14 \+\/- 1/);
});

test('the channel chooses the loudness: the mix, check and the QA metadata follow it', async () => {
  config('audio:\n  lufs: -20\n');
  const { mp4 } = await renderItem(project, 'venus-day', { tts: 'tone' });
  const { lufs } = probe(mp4);
  assert.ok(Math.abs(lufs + 20) <= 1, `${lufs} LUFS`);
  assert.deepEqual(check().errors, []);
  assert.equal(JSON.parse(readFileSync(join(prepareQa(project, 'venus-day'), 'video.json'), 'utf8')).targetLufs, -20);
  config('audio:\n  lufs: -14\n');
  assert.match(check().errors.join(), /loudness is \S+ LUFS, expected -14/);
  for (const bad of ['audio:\n  lufs: loud\n', 'audio:\n  lufs: -2\n', 'audio:\n  volume: -16\n', 'audio: -16\n']) {
    config(bad);
    await assert.rejects(renderItem(project, 'venus-day', { tts: 'tone' }), /shortforge\.config\.yaml: audio/, bad);
    assert.match(check().errors.join(), /shortforge\.config\.yaml: audio/, bad);
  }
  rmSync(join(project, 'shortforge.config.yaml'));
});

test('a number written in words with no fact cited is a warning, in English and Spanish', () => {
  const original = json('script.json');
  const said = (language, narration, facts = []) => {
    save('script.json', { ...original, language, scenes: original.scenes.map((s) => (s.id === 's3' ? { ...s, narration, onScreen: 'Orbit', facts } : s)) });
    const { errors, notes } = check();
    assert.ok(!errors.join().includes('script.json'), errors.join('\n'));
    return notes.filter((note) => note.includes('in words'));
  };
  for (const [language, narration, word] of [
    ['en', 'It goes round in about two hundred days.', 'two'],
    ['en', 'Thousands of them circle the Sun.', 'Thousands'],
    ['es', 'Tarda doscientos días en dar la vuelta.', 'doscientos'],
    ['es-AR', 'Dura dieciséis horas.', 'dieciséis'],
  ]) {
    const [note, ...others] = said(language, narration);
    assert.equal(others.length, 0);
    assert.match(note, new RegExp(`scene s3 states a number in words \\("${word}"\\) without citing a fact`));
    assert.deepEqual(said(language, narration, ['f2']), []);
  }
  assert.deepEqual(said('en', 'No one knows why, once you look: someone often does.'), []);
  assert.deepEqual(said('es', 'Uno de los planetas, una vez más, en un milenio.'), []);
  // Everything shown counts, as it does for figures.
  for (const field of ['onScreen', 'note', 'label']) {
    save('script.json', { ...original, language: 'es', scenes: original.scenes.map((s) => (s.id === 's3' ? { ...s, narration: 'La órbita.', onScreen: 'Órbita', facts: [], [field]: 'DOSCIENTOS DÍAS' } : s)) });
    assert.match(check().notes.join('\n'), /scene s3 states a number in words \("DOSCIENTOS"\)/, field);
  }
  save('script.json', original);
});

test('audio.lufs takes -30 to -8 and nothing quieter or louder', () => {
  for (const lufs of [-30, -8]) {
    config(`audio:\n  lufs: ${lufs}\n`);
    assert.equal(loadLoudness(project), lufs);
  }
  for (const lufs of [-60, -30.5, -7.5]) {
    config(`audio:\n  lufs: ${lufs}\n`);
    assert.throws(() => loadLoudness(project), /audio\.lufs must be a number from -30 to -8/, String(lufs));
  }
  rmSync(join(project, 'shortforge.config.yaml'));
});

test('approve refuses without a passing blind QA of this video, and writes nothing', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  for (const file of ['approval.json', 'qa-report.json']) rmSync(join(item, file), { force: true });
  const passed = { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }] };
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

test('approve warns, without refusing, when the review says it was not blind', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  const report = { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }] };
  for (const [blind, said] of [[false, 1], [true, 0], [undefined, 0]]) {
    save('qa-report.json', { ...report, blind });
    const warnings = [];
    assert.ok(existsSync(approve(project, 'venus-day', { by: 'test', platforms: ['youtube'], warn: (text) => warnings.push(text) })));
    assert.equal(warnings.length, said, String(blind));
    if (said) assert.match(warnings[0], /review was not blind/);
    rmSync(join(item, 'approval.json'));
  }
});

test('the YouTube label is still to be set, without saying the video is realistic', async () => {
  await renderItem(project, 'venus-day', { tts: 'tone' });
  save('publish-plan.json', { id: 'venus-day', posts: [{ platform: 'youtube', title: 'Venus', visibility: 'private' }] });
  prepareQa(project, 'venus-day');
  save('qa-report.json', { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha256('out/video.mp4'), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }] });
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
  save('qa-report.json', { id: 'venus-day', video: 'out/video.mp4', videoSha256: sha, verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }] });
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
