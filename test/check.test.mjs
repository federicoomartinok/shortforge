import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';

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
  assert.equal(items, 1);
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
      videoSha256: createHash('sha256').update('approved').digest('hex'), platforms: ['youtube'],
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
      videoSha256: createHash('sha256').update('x').digest('hex'), platforms: ['youtube'],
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
