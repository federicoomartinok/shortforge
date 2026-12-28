import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { loadValidators, SCHEMA_NAMES } from '../cli/lib/schemas.mjs';

const validators = loadValidators();
const at = '2026-01-01T00:00:00Z';
const hash = 'a'.repeat(64);

const valid = {
  idea: { title: 't', brief: 'b', language: 'en', targetSeconds: 30, platforms: ['youtube'] },
  research: { facts: [{ id: 'f1', claim: 'c', status: 'unverified' }] },
  script: { title: 't', language: 'en', scenes: [{ id: 's1', narration: 'n', visual: 'v', seconds: 3 }] },
  'render-plan': { width: 1080, height: 1920, fps: 30, voice: { provider: 'silent' }, scenes: [{ scene: 's1', seconds: 3, layers: [{ type: 'background' }] }] },
  'text-boxes': { videoSha256: hash, sourceSha256: hash, width: 1080, height: 1920, boxes: [] },
  composition: {
    version: 1, engine: 'shorts-engine', engineVersion: '9.9.9', videoSha256: hash, frame: { width: 1080, height: 1920, fps: 30, frames: 30 },
    safeArea: { left: 60, top: 250, right: 900, bottom: 1480 }, colors: { text: '#FFFFFF', highlight: '#4CC9FF', outline: '#0E0F13' },
    scenes: [{ id: 's1', start: 0, end: 30, texts: [], pictures: [] }], measured: { texts: [] },
  },
  'qa-report': { video: 'out/a.mp4', verdict: 'pass', checks: [{ question: 'q', answer: 'yes', evidence: 'e' }] },
  approval: { approvedBy: 'owner', approvedAt: at, video: 'out/a.mp4', videoSha1: hash.slice(0, 40), videoSha256: hash, platforms: ['tiktok'] },
  'publish-plan': { posts: [{ platform: 'youtube', title: 't', visibility: 'private' }] },
  publication: { results: [{ platform: 'youtube', status: 'uploaded', at, videoSha256: hash }] },
  metrics: { snapshots: [{ platform: 'youtube', takenAt: at, views: 1 }] },
  replies: { replies: [{ platform: 'youtube', commentId: '1', comment: 'c', category: 'question', status: 'draft', draft: 'd' }] },
  insights: { assessedAt: at, verdict: 'inconclusive', evidence: 'e', lessons: ['l'] },
  schedule: { entries: [{ network: 'fake', at, status: 'pending' }] },
  'action-state': { at, who: 'cli', action: 'publish', network: 'fake', key: `sf-${'a'.repeat(32)}`, state: 'planned' },
  state: { step: 'idea', owner: null, blocked: null, updatedAt: at },
};

test('every schema file has a validator and a sample', () => {
  assert.equal(readdirSync(new URL('../schemas', import.meta.url)).length, SCHEMA_NAMES.length);
  // "policy" is a channel file with no id: see schedule.test.mjs.
  assert.deepEqual(Object.keys(valid).sort(), SCHEMA_NAMES.filter((n) => n !== 'policy').sort());
});

for (const [name, body] of Object.entries(valid)) {
  test(`${name}: accepts a valid sample and rejects bad ones`, () => {
    const validate = validators[name];
    const sample = { id: 'demo-1', ...body };
    assert.ok(validate(sample), JSON.stringify(validate.errors));
    assert.ok(!validate({ ...sample, id: 'Bad Id' }), 'bad id');
    assert.ok(!validate({ ...sample, extra: 1 }), 'unknown property');
    const { id, ...withoutId } = sample;
    assert.ok(!validate(withoutId), 'missing id');
  });
}

test('research: a verified fact needs a source', () => {
  const fact = { id: 'f1', claim: 'c', status: 'verified' };
  assert.ok(!validators.research({ id: 'x', facts: [fact] }));
  assert.ok(!validators.research({ id: 'x', facts: [{ ...fact, sources: [] }] }));
  assert.ok(validators.research({ id: 'x', facts: [{ ...fact, sources: [{ url: 'https://example.org/a', title: 'A' }] }] }));
});
