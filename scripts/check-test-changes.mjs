#!/usr/bin/env node
// A pull request that touches test/ or evals/ must say so: its description needs a
// "Test changes" section (or "Cambios en tests") saying what changed in the tests
// and why. Editing a test to get green is a way to cheat; this makes it visible.
// No network access.
//
//   node scripts/check-test-changes.mjs --range <base> <head> --body <file>
//   node scripts/check-test-changes.mjs --files <file> --body <file>   (one path per line)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The tests, and the eval cases (a trap deleted or loosened is a weaker test).
const TESTS = /^(?:test|evals)\//;
const HEADING = /^#{1,6}[ \t]*(?:test changes|cambios en tests)[ \t]*:?[ \t]*$/i;
// Text that says nothing, once comments are removed. The section only exists
// because tests changed, so "none" is not an answer.
const EMPTY = /^(?:[-*]\s*)?(?:tbd|todo|\.{3}|…|n\/?a|none|no|nothing|ninguno|nada|-|)\.?$/i;

/** The paths among `files` that are tests. */
export const touchedTests = (files) => files.map((f) => f.trim().replaceAll('\\', '/')).filter((f) => TESTS.test(f));

/** The text under the "Test changes" heading, or null when there is none. */
export function testChangesSection(body) {
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  const start = lines.findIndex((line) => HEADING.test(line.trim()));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

/** Problems with a pull request that changes `files` and is described by `body`. */
export function problems(files, body) {
  const tests = touchedTests(files);
  if (!tests.length) return [];
  const section = testChangesSection(body);
  const list = tests.slice(0, 5).join(', ') + (tests.length > 5 ? `, and ${tests.length - 5} more` : '');
  if (section === null) return [`this change touches tests (${list}) but the description has no "Test changes" section`];
  const text = section.replace(/<!--[\s\S]*?-->/g, '');
  if (text.split('\n').every((line) => EMPTY.test(line.trim()))) {
    return ['the "Test changes" section is empty: say which tests changed and why (a new test is enough: "Added X")'];
  }
  return [];
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

function main(args) {
  const value = (flag, n = 1) => { const at = args.indexOf(flag); return at === -1 ? undefined : args[at + n]; };
  const bodyFile = value('--body');
  let files;
  if (value('--range') && value('--range', 2)) files = git('diff', '--name-only', '--no-renames', `${value('--range')}...${value('--range', 2)}`).split('\n').filter(Boolean);
  else if (value('--files')) files = readFileSync(value('--files'), 'utf8').split('\n').filter(Boolean);
  if (!bodyFile || !files) {
    console.error('usage: check-test-changes.mjs (--range <base> <head> | --files <file>) --body <file>');
    return 2;
  }
  const found = problems(files, readFileSync(bodyFile, 'utf8'));
  for (const message of found) console.error(`test-changes: ${message}`);
  if (found.length) {
    console.error('test-changes: add a "## Test changes" section to the PR description. A test is changed on its own, with the reason; never to get a failing run to pass.');
    return 1;
  }
  console.log(`test-changes: ${touchedTests(files).length} test file(s) changed, described as needed`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
