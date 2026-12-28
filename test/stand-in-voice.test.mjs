// A video made with sounds in place of a voice, like the tones of the examples, is
// a demonstration: "check" says so and "approve" refuses it, with either engine.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { sha1, sha256 } from '../cli/lib/hash.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { runDue, schedule } from '../cli/lib/schedule.mjs';
import { loadProvider } from '../providers/tts/index.mjs';
import { passBlindQa } from './fixtures/blind-qa.mjs';

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-stand-in-'))) - 1];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const id = 'venus-day';
const DEMO = /demonstration: it has tones in place of a voice, so it cannot be approved\. Choose a voice and render again: shortforge render venus-day --tts <name>, or --audio <file>/;

/** The demo channel, tones included, with a video of one scene: enough, and quick. */
function channel() {
  const root = temp();
  cpSync(example, root, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  const item = join(root, 'work', id);
  const read = (name) => JSON.parse(readFileSync(join(item, name), 'utf8'));
  const save = (name, data) => writeFileSync(join(item, name), JSON.stringify(data));
  const script = read('script.json');
  save('script.json', { ...script, scenes: script.scenes.slice(0, 1) });
  const video = join(item, 'out', 'video.mp4');
  return {
    root, item, read, save,
    render: (options) => renderItem(root, id, options),
    check: () => checkWork(root, { id }),
    approve: () => approve(root, id, { platforms: ['youtube'], by: 'owner' }),
    // What "approve" would write, as if someone had written it by hand.
    forge: () => save('approval.json', {
      id, approvedBy: 'owner', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4',
      videoSha1: sha1(readFileSync(video)), videoSha256: sha256(readFileSync(video)), platforms: ['youtube'],
    }),
  };
}

for (const engine of ['built-in', 'shorts-engine']) {
  test(`${engine}: a video made with tones is a demonstration, and stays one`, async () => {
    const p = channel();
    await p.render({ engine, tts: 'tones' });
    passBlindQa(p.root, id);
    const { errors, notes } = p.check();
    assert.deepEqual(errors, []);
    assert.match(notes.join('\n'), DEMO);
    assert.throws(p.approve, (error) => /^not approved: /.test(error.message) && DEMO.test(error.message));
    assert.ok(!existsSync(join(p.item, 'approval.json')));
    p.forge();
    assert.match(p.check().errors.join('\n'), /approval\.json: a demonstration cannot be approved/);
    rmSync(join(p.item, 'approval.json'));

    // Without its mark the plan is not the one the video was made from.
    const plan = p.read('render-plan.json');
    assert.deepEqual(plan.voice, { provider: 'tones', standIn: 'tones' });
    p.save('render-plan.json', { ...plan, voice: { provider: 'tones' } });
    assert.match(p.check().errors.join('\n'), /changed since this render/);
    assert.throws(p.approve, /changed since this render/);
    p.save('render-plan.json', plan);

    // The same take, given as if it were a recording.
    const take = join(p.root, 'narration.wav');
    cpSync(join(p.item, 'out', 'audio', '1.wav'), take);
    await p.render({ audio: take });
    assert.deepEqual(p.read('render-plan.json').voice, { provider: 'file', name: 'narration.wav', standIn: 'tones' });
    passBlindQa(p.root, id);
    assert.match(p.check().notes.join('\n'), DEMO);
    assert.throws(p.approve, DEMO);
  });

  test(`${engine}: a voice that declares nothing is a real one, before and after this mark`, async () => {
    const p = channel();
    // The same sound, so nothing is decided by listening.
    const tones = readFileSync(join(p.root, 'tts', 'tones.mjs'), 'utf8');
    writeFileSync(join(p.root, 'tts', 'mine.mjs'), tones.replace(/^export const standIn.*$/m, ''));
    await p.render({ engine, tts: 'tones' });
    await p.render({ tts: 'mine' });
    // What a plan had before the mark existed: with no new field, its hash is the same.
    assert.deepEqual(p.read('render-plan.json').voice, { provider: 'mine' });
    passBlindQa(p.root, id);
    p.approve();
    const { errors, notes } = p.check();
    assert.deepEqual(errors, []);
    assert.doesNotMatch(notes.join('\n'), /demonstration/);
  });
}

test('"auto" never sends a demonstration', async () => {
  const p = channel();
  await p.render({ tts: 'tones' });
  passBlindQa(p.root, id);
  writeFileSync(join(p.root, 'channel', 'policy.yaml'), 'networks:\n  fake:\n    publish: auto\n');
  const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_KEYCHAIN: 'off' };
  await schedule(p.root, id, { at: '2026-01-01T10:00:00Z', network: 'fake', env });
  const [result] = await runDue(p.root, { env });
  assert.equal(result.status, 'waiting');
  assert.match(result.detail, DEMO);
});

test('what a voice module declares is a short text', async () => {
  const root = temp();
  cpSync(join(example, 'tts'), join(root, 'tts'), { recursive: true });
  assert.equal((await loadProvider('tones', root)).standIn, 'tones');
  const code = readFileSync(join(root, 'tts', 'tones.mjs'), 'utf8');
  for (const [name, value] of [['yes', 'true'], ['empty', "''"], ['lines', "'a\\nb'"]]) {
    writeFileSync(join(root, 'tts', `${name}.mjs`), code.replace(/^(export const standIn = ).*$/m, `$1${value};`));
    await assert.rejects(loadProvider(name, root), /"standIn" must be a short text/, name);
  }
});
