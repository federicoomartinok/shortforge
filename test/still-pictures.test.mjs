// "check" notes a picture or a drawing that stays still for too long. No video is
// rendered: what a render leaves (its report and composition) is written here.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { checkWork } from '../cli/lib/check.mjs';
import { ffmpeg } from '../cli/lib/engine.mjs';
import { loadValidators } from '../cli/lib/schemas.mjs';
import { sourceHash } from '../cli/lib/shorts-engine.mjs';

const temp = mkdtempSync(join(tmpdir(), 'sf-still-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const root = join(temp, 'project');
const item = join(root, 'work', 'ice');
mkdirSync(join(item, 'assets'), { recursive: true });
mkdirSync(join(item, 'out'), { recursive: true });
const sha = (data) => createHash('sha256').update(data).digest('hex');
const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
const licensed = (asset) => writeFileSync(join(root, `${asset}.license.json`), JSON.stringify({ license: 'CC0-1.0', source: 'drawn by this test' }));

const path = (name) => `work/ice/assets/${name}`;
for (const name of ['room.png', 'balance.png', 'more.png']) {
  writeFileSync(join(root, path(name)), createCanvas(1080, 1920).toBuffer('image/png'));
  licensed(path(name));
}
const script = { id: 'ice', title: 'Ice', language: 'en', scenes: [{ id: 'intro', narration: 'Cold water.', visual: 'v' }, { id: 'room', narration: 'So a block of ice weighs less.', visual: 'v' }] };
save('script.json', script);
save('state.json', { id: 'ice', step: 'idea', owner: 'orchestrator', blocked: null, updatedAt: '2026-01-15T12:00:00Z' });
save('research.json', { id: 'ice', facts: [{ id: 'f1', claim: 'Ice floats on water.', status: 'unverified' }] });

const picture = (name, more = {}) => ({ type: 'image', asset: path(name), fit: 'fill', center: { x: 0.5, y: 0.5 }, ...more });
const planOf = (shots, seconds = 6.4333) => ({
  id: 'ice', width: 1080, height: 1920, fps: 30, engine: 'shorts-engine', voice: { provider: 'mine' },
  scenes: [{ scene: 'intro', seconds: 19.7, layers: [picture('room.png', { move: { type: 'in' } }), { type: 'caption' }] }, { scene: 'room', seconds, layers: [...shots, { type: 'caption' }] }],
});
const notes = () => checkWork(root, { id: 'ice' }).notes.filter((line) => /stays still/.test(line));

/** The plan, and no video made from it. */
function planned(shots, seconds) {
  for (const file of ['video.mp4', 'engine-report.json', 'composition.json']) rmSync(join(item, 'out', file), { force: true });
  const plan = planOf(shots, seconds);
  assert.ok(loadValidators()['render-plan'](plan), JSON.stringify(plan));
  save('render-plan.json', plan);
  return plan;
}

/** What a render of the plan leaves. "frames" has [start, end] of each picture of the second scene, which starts at frame 591. */
function rendered(shots, frames, { texts = [], stale = false, end = 784 } = {}) {
  const plan = planned(shots, (end - 591) / 30);
  writeFileSync(join(item, 'out', 'video.mp4'), 'x');
  save('out/engine-report.json', { id: 'ice', engine: 'shorts-engine', engineVersion: '1', sourceSha256: stale ? '0'.repeat(64) : sourceHash(plan, script, root), videoSha256: sha('x'), safeArea: { top: 999, right: 999, bottom: 999, left: 999 } });
  const drawn = (layer, [start, last]) => ({ source: layer.asset, type: layer.type, start, end: last, band: false, box: { x: 0, y: 0, width: 1080, height: 1920 } });
  const composition = {
    version: 1, id: 'ice', engine: 'shorts-engine', engineVersion: '1', videoSha256: sha('x'), frame: { width: 1080, height: 1920, fps: 30, frames: end },
    safeArea: { left: 60, top: 220, right: 900, bottom: 1520 }, colors: { text: '#ffffff', highlight: '#4cc9ff', outline: '#000000' }, measured: { reason: 'not looked at' },
    scenes: [
      { id: 'intro', start: 0, end: 591, texts: [], pictures: [drawn(plan.scenes[0].layers[0], [0, 591])] },
      { id: 'room', start: 591, end, texts, pictures: frames.map((span, i) => drawn(shots[i], span)) },
    ],
  };
  assert.ok(loadValidators().composition(composition), JSON.stringify(loadValidators().composition.errors));
  save('out/composition.json', composition);
}

const number = (start, end, text) => ({ id: `n${start}`, kind: 'number', block: 'main', text, start, end, still: start, size: 100, lines: 1, outline: 4, box: { x: 300, y: 500, width: 400, height: 200 } });
const steps = [picture('room.png'), picture('balance.png', { at: '@So' })];

test('a drawing still for 3.8 s is noted with its scene, file, field and seconds', () => {
  rendered(steps, [[591, 671], [671, 784]]);
  assert.deepEqual(notes(), ['work/ice: scene room, image work/ice/assets/balance.png (render-plan.json: scenes[1].layers[1]) stays still for 3.8 s, from 22.4 to 26.1 s of the video (limit 3 s): show another step or picture there, or give it "move", which needs "fit": "fill", unless it is still on purpose']);
});

test('no note with "move", with steps under 3 s, or for a picture of exactly 3 s', () => {
  rendered(steps, [[591, 671], [671, 784]]);
  assert.equal(notes().length, 1);
  rendered([steps[0], picture('balance.png', { at: '@So', move: { type: 'in' } })], [[591, 671], [671, 784]]);
  assert.deepEqual(notes(), []);
  rendered([...steps, picture('more.png', { at: '@less' })], [[591, 650], [650, 720], [720, 784]]);
  assert.deepEqual(notes(), []);
  rendered(steps, [[591, 681], [681, 771]], { end: 771 });
  assert.deepEqual(notes(), []);
});

test('a number that counts breaks the stillness only while it counts', () => {
  const alone = [picture('balance.png')];
  rendered(alone, [[591, 784]]);
  assert.equal(notes().length, 1);
  rendered(alone, [[591, 784]], { texts: [number(651, 660, '10'), number(660, 700, '50'), number(700, 784, '90')] });
  assert.deepEqual(notes(), []);
  rendered(alone, [[591, 784]], { texts: [number(750, 760, '10'), number(760, 784, '90')] });
  assert.match(notes().join(), /stays still for 5\.3 s, from 19\.7 to 25\.0 s of the video/);
});

test('before there is a video, only what two "at" of the plan fix is said', () => {
  planned([picture('room.png'), picture('balance.png', { at: 5 }), picture('more.png', { at: 6 })]);
  assert.deepEqual(notes().map((line) => line.replace(/^.*scenes/, 'scenes').replace(/\): show.*$/, ')')), ['scenes[1].layers[0]) stays still for 5.0 s, from 0.0 to 5.0 s of the scene, by its "at" (limit 3 s)']);
  planned([picture('room.png'), picture('balance.png', { at: 'end-5' }), picture('more.png', { at: 'end-1' })]);
  assert.match(notes().join(), /balance\.png .* stays still for 4\.0 s, from 5\.0 to 1\.0 s before the end of the scene/);
  // A word, the end of a scene and equal parts wait for the voice.
  for (const shots of [[picture('balance.png')], steps, [picture('room.png'), picture('balance.png')]]) {
    planned(shots, 30);
    assert.deepEqual(notes(), [], JSON.stringify(shots));
  }
});

test('seconds of a video made from another plan are not used', () => {
  rendered(steps, [[591, 671], [671, 784]]);
  assert.equal(notes().length, 1);
  rendered(steps, [[591, 671], [671, 784]], { stale: true });
  assert.deepEqual(notes(), []);
});

test('a frozen last frame of a clip is noted, and only with "freeze"', () => {
  const clip = path('short.mp4');
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=30:d=2', '-pix_fmt', 'yuv420p', join(root, clip)]);
  licensed(clip);
  const film = (more) => ({ type: 'clip', asset: clip, fit: 'fill', ...more });
  rendered([film({ freeze: true })], [[591, 784]]);
  assert.match(notes().join(), /scene room, clip work\/ice\/assets\/short\.mp4 .* stays still on its last frame for 4\.4 s, from 21\.7 to 26\.1 s of the video \(limit 3 s\): use a longer clip/);
  rendered([film({ freeze: true, speed: 0.5 })], [[591, 784]]);
  assert.deepEqual(notes(), []);
  rendered([film()], [[591, 784]]);
  assert.deepEqual(notes(), []);
});

test('the limit is set in shortforge.config.yaml, and a value that is not one is refused', (t) => {
  const config = join(root, 'shortforge.config.yaml');
  t.after(() => rmSync(config, { force: true }));
  rendered(steps, [[591, 671], [671, 784]]);
  writeFileSync(config, 'check: { stillSeconds: 4 }\n');
  assert.deepEqual(notes(), []);
  writeFileSync(config, 'check: { stillSeconds: 2.5 }\n');
  assert.equal(notes().length, 2);
  for (const [value, refusal] of [
    ['check: { stillSeconds: 0 }', /check\.stillSeconds must be a number of seconds above 0/],
    ['check: { stillSeconds: "3" }', /check\.stillSeconds must be a number/],
    ['check: { stillSeconds: .inf }', /check\.stillSeconds must be a number/],
    ['check: { still: 3 }', /check has an unknown setting "still" \(known: stillSeconds\)/],
    ['check: 3', /check must be a mapping/],
  ]) {
    writeFileSync(config, `${value}\n`);
    assert.match(checkWork(root, { id: 'ice' }).errors.join('\n'), refusal, value);
  }
});

test('the note leaves the exit code of "check" as it was', () => {
  planned([picture('room.png'), picture('balance.png', { at: 5 })]);
  const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
  const out = execFileSync(process.execPath, [cli, 'check', '--dir', root], { encoding: 'utf8' });
  assert.match(out, /note: work\/ice: scene room, image .*stays still for 5\.0 s/);
  assert.match(out, /0 error\(s\)/);
});

test('a video already approved is not asked to change', () => {
  rendered(steps, [[591, 671], [671, 784]]);
  assert.equal(notes().length, 1);
  save('approval.json', { id: 'ice', approvedBy: 'owner', approvedAt: '2026-01-15T12:00:00Z', video: 'out/video.mp4', videoSha1: '0'.repeat(40), videoSha256: sha('x'), platforms: ['youtube'] });
  assert.deepEqual(notes(), []);
  rmSync(join(item, 'approval.json'));
});
