import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { passBlindQa } from './fixtures/blind-qa.mjs';

const sha1 = (text) => createHash('sha1').update(text).digest('hex');

const example = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));

function broken(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'sf-check-'));
  // A developer may have rendered the example locally; start from sources only.
  cpSync(example, dir, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  const item = join(dir, 'work', 'venus-day');
  const json = (name, change) => {
    const file = join(item, `${name}.json`);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    change(data);
    writeFileSync(file, JSON.stringify(data));
  };
  edit({ item, json });
  return checkWork(dir).errors.join('\n');
}

test('the demo channel passes', () => {
  const { items, errors } = checkWork(example);
  assert.equal(items, 2);
  assert.deepEqual(errors, []);
});

test('rejects an id that differs from the folder', () => {
  assert.match(broken(({ json }) => json('idea', (d) => { d.id = 'other'; })), /does not match folder/);
});

test('rejects a verified fact without a source', () => {
  assert.match(broken(({ json }) => json('research', (d) => { delete d.facts[0].sources; })), /research\.json/);
});

test('rejects stating an unverified fact unless hedged', () => {
  const cite = (hedged) => broken(({ json }) => json('script', (d) => { d.scenes[0].facts = ['f3']; d.scenes[0].hedged = hedged; }));
  assert.match(cite(false), /unverified fact/);
  assert.equal(cite(true), '');
});

test('rejects an unknown fact and an uncited number', () => {
  assert.match(broken(({ json }) => json('script', (d) => { d.scenes[0].facts = ['zz']; })), /unknown fact/);
  assert.match(broken(({ json }) => json('script', (d) => { delete d.scenes[1].facts; })), /number without citing/);
});

test('approval is bound to the video hash', () => {
  const run = (contentAfter) => broken(({ item }) => {
    mkdirSync(join(item, 'out'));
    writeFileSync(join(item, 'out', 'video.mp4'), contentAfter);
    writeFileSync(join(item, 'approval.json'), JSON.stringify({
      id: 'venus-day', approvedBy: 'owner', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4',
      videoSha1: sha1('approved'), videoSha256: createHash('sha256').update('approved').digest('hex'), platforms: ['youtube'],
    }));
  });
  // The stand-in is not a real video, so only look at the approval errors.
  assert.doesNotMatch(run('approved'), /approval\.json/);
  assert.match(run('changed'), /changed after approval/);
});

test('only the verified video can be approved', () => {
  const errors = broken(({ item }) => {
    writeFileSync(join(item, 'other.mp4'), 'x');
    writeFileSync(join(item, 'approval.json'), JSON.stringify({
      id: 'venus-day', approvedBy: 'owner', approvedAt: '2026-01-01T00:00:00Z', video: 'other.mp4',
      videoSha1: sha1('x'), videoSha256: createHash('sha256').update('x').digest('hex'), platforms: ['youtube'],
    }));
  });
  assert.match(errors, /video must be "out\/video\.mp4"/);
});

test('rejects a publication without approval', () => {
  const errors = broken(({ item }) => writeFileSync(join(item, 'publication.json'), JSON.stringify({
    id: 'venus-day', results: [{ platform: 'youtube', status: 'uploaded', at: '2026-01-01T00:00:00Z', videoSha256: 'a'.repeat(64) }],
  })));
  assert.match(errors, /without a valid approval/);
});

test('a missing FFmpeg is reported next to the other errors, not instead of them', () => {
  const previous = process.env.SHORTFORGE_FFMPEG;
  process.env.SHORTFORGE_FFMPEG = join(tmpdir(), 'sf-no-ffmpeg');
  try {
    const errors = broken(({ item, json }) => {
      json('idea', (d) => { d.id = 'other'; });
      mkdirSync(join(item, 'out'));
      writeFileSync(join(item, 'out', 'video.mp4'), 'x');
    });
    assert.match(errors, /does not match folder/);
    assert.match(errors, /video\.mp4: cannot be analyzed\. SHORTFORGE_FFMPEG/);
  } finally {
    if (previous === undefined) delete process.env.SHORTFORGE_FFMPEG;
    else process.env.SHORTFORGE_FFMPEG = previous;
  }
});

test('an image asset that is a folder is reported, even while verifying a render', () => {
  const errors = broken(({ item, json }) => {
    json('render-plan', (d) => { d.scenes[0].layers.push({ type: 'image', asset: 'work' }); });
    mkdirSync(join(item, 'out'));
    writeFileSync(join(item, 'out', 'textBoxes.json'), JSON.stringify({
      id: 'venus-day', width: 1080, height: 1920, videoSha256: 'a'.repeat(64), sourceSha256: 'a'.repeat(64), boxes: [],
    }));
  });
  assert.match(errors, /image "work" is not a file/);
  assert.match(errors, /changed since this render/);
});

test('the FFmpeg install steps are printed once, however many items need them', () => {
  const previous = process.env.SHORTFORGE_FFMPEG;
  process.env.SHORTFORGE_FFMPEG = join(tmpdir(), 'sf-no-ffmpeg');
  try {
    const errors = broken(({ item }) => {
      for (const dir of [item, join(item, '..', 'second')]) {
        mkdirSync(join(dir, 'out'), { recursive: true });
        writeFileSync(join(dir, 'out', 'video.mp4'), 'x');
      }
    });
    assert.equal(errors.match(/cannot be analyzed/g).length, 2);
    assert.equal(errors.match(/brew install ffmpeg/g).length, 1);
  } finally {
    if (previous === undefined) delete process.env.SHORTFORGE_FFMPEG;
    else process.env.SHORTFORGE_FFMPEG = previous;
  }
});

const approvalFor = (platforms) => ({
  id: 'venus-day', approvedBy: 'owner', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4',
  videoSha1: sha1('v'), videoSha256: createHash('sha256').update('v').digest('hex'), platforms,
});
const errorsFor = (approval) => broken(({ item }) => {
  mkdirSync(join(item, 'out'));
  writeFileSync(join(item, 'out', 'video.mp4'), 'v');
  writeFileSync(join(item, 'approval.json'), JSON.stringify(approval));
});

test('the approval records the hashes of the video: either one differing is caught', () => {
  assert.doesNotMatch(errorsFor(approvalFor(['youtube'])), /approval\.json/);
  assert.match(errorsFor({ ...approvalFor(['youtube']), videoSha1: sha1('other') }), /changed after approval/);
  assert.match(errorsFor({ ...approvalFor(['youtube']), videoSha256: '0'.repeat(64) }), /changed after approval/);
  // A leftover "seal" field is not part of the contract any more.
  assert.match(errorsFor({ ...approvalFor(['youtube']), seal: 'a'.repeat(64) }), /approval\.json/);
});

test('approve records the video hashes and who said OK, with no key and no terminal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-approve-'));
  cpSync(example, dir, { recursive: true, filter: (path) => !/[\/](out|qa-input)$/.test(path) });
  const item = join(dir, 'work', 'venus-day');
  mkdirSync(join(item, 'out'));
  writeFileSync(join(item, 'out', 'video.mp4'), 'v');
  passBlindQa(dir, 'venus-day');
  // The stand-in is not a real video, so check fails and nothing is written.
  assert.throws(() => approve(dir, 'venus-day', { by: 'owner' }), /fix these first/);
  assert.equal(existsSync(join(item, 'approval.json')), false);
  assert.throws(() => approve(dir, 'venus-day', {}), /--by/);
});
