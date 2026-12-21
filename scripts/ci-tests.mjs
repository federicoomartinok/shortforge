#!/usr/bin/env node
// Runs one part of the test suite on CI. Parts are filled by how long each file
// takes, so they finish together, and the longest files start first.
//
//   node scripts/ci-tests.mjs <part> <parts>
//
// Every file "node --test" would find under test/ is in exactly one part. A file
// with no time below is still run; add its time when a part gets slow.
import { readdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from 'node:test';
import { tap } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));

// Seconds each file took on CI, [Linux, Windows]. Only the balance depends on them.
export const SECONDS = JSON.parse(readFileSync(new URL('test-seconds.json', import.meta.url), 'utf8'));
const UNTIMED = [2, 4];

// The files "node --test" finds with no arguments: every script under test/,
// except in hidden folders and node_modules.
export const testFiles = (root = repo) => readdirSync(join(root, 'test'), { recursive: true })
  .map((path) => `test/${path.replaceAll('\\', '/')}`)
  .filter((path) => /\.[cm]?js$/.test(path) && !/\/(?:\.|node_modules\/)/.test(path))
  .sort();

// Longest first, each to the part with the least so far.
export function split(files, parts, column) {
  const seconds = (file) => (SECONDS[file] ?? UNTIMED)[column];
  const out = Array.from({ length: parts }, () => ({ seconds: 0, files: [] }));
  for (const file of [...files].sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b))) {
    const least = out.reduce((best, part) => (part.seconds < best.seconds ? part : best));
    least.files.push(file);
    least.seconds += seconds(file);
  }
  return out.map((part) => part.files);
}

function main([part, parts]) {
  const index = Number(part) - 1;
  const total = Number(parts);
  if (!Number.isInteger(total) || !Number.isInteger(index) || index < 0 || index >= total) {
    console.error('usage: ci-tests.mjs <part> <parts>');
    process.exitCode = 2;
    return;
  }
  const files = split(testFiles(), total, process.platform === 'win32' ? 1 : 0)[index];
  if (!files.length) {
    console.error(`part ${part}/${parts} has no test files`);
    process.exitCode = 1;
    return;
  }
  // Tests spend much of their time waiting on FFmpeg and other processes, so one
  // file per core; "node --test" leaves a core idle.
  const stream = run({ files: files.map((file) => resolve(repo, file)), concurrency: availableParallelism() });
  stream.on('test:fail', ({ todo, skip }) => {
    if (!todo && !skip) process.exitCode = 1;
  });
  stream.compose(tap).pipe(process.stdout);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main(process.argv.slice(2));
