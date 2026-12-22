import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { diagrams } from '../scripts/diagrams/build.mjs';

test('committed diagrams match their specs and stay self-contained', () => {
  const files = Object.entries(diagrams());
  // By name, so no diagram loses a language unnoticed. video-flow is English
  // only: its .es files are the previous version and are not generated.
  assert.deepEqual(files.map(([name]) => name), [
    'architecture.svg', 'architecture.es.svg', 'pr-cycle.svg', 'pr-cycle.es.svg',
    'roles-cards.svg', 'roles-cards.es.svg', 'video-flow.svg',
  ]);
  for (const [name, content] of files) {
    const committed = readFileSync(new URL(`../assets/diagrams/${name}`, import.meta.url), 'utf8');
    assert.equal(committed.replace(/\r\n/g, '\n'), content, `${name}: run "npm run diagrams"`);
    assert.ok(Buffer.byteLength(content) < 60 * 1024, `${name} is over 60 KB`);
    assert.doesNotMatch(content, /<script|@import|href="(?!#)|url\(/i, `${name} loads something or runs code`);
    assert.doesNotMatch(content, />undefined<|NaN|\[object/, `${name} has a broken value`);
    // Windows reports reduced motion whenever animation effects are off, so a
    // rule that stops the animation there made the README static for many readers.
    assert.doesNotMatch(content, /animation:none!important|prefers-reduced-motion/, `${name} stops its animation under reduced motion`);
  }
});
