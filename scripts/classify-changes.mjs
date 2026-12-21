#!/usr/bin/env node
// Says whether a pull request changes only documents, so CI can take its short
// path. CI runs the BASE branch's copy of this file: a pull request cannot
// widen the list below to skip its own checks.
//
//   node scripts/classify-changes.mjs --range <base> <head>   prints "light" or "full"
//   node scripts/classify-changes.mjs --doc-tests             prints the short path's test files
//
// It imports only Node, so it runs before "npm ci".
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Documents that no part of the program reads or copies. A closed list, one file
// per line: anything else runs every check. Not here, though they are in docs/:
// the pages the program and its skills send a reader to (voice.md,
// render-plan.md, support.md, comments.md, metrics.md, connectors/).
export const DOCS = [
  '.github/pull_request_template.md',
  'README.md',
  'README.es.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'docs/CHANGELOG.md',
  'docs/all-docs.md',
  'docs/compatibility.md',
  'docs/decisions/0001-sync-engine.md',
  'docs/getting-started.md',
  'docs/harness.md',
  'docs/how-changes-are-made.md',
  'docs/how-it-works.md',
  'docs/memory.md',
  'docs/overview.md',
  'docs/practices.md',
  'docs/publishing.md',
  'docs/quick-start.md',
  'docs/roles-and-tools.md',
  'docs/verification.md',
];

// Every other tracked .md, with why a change to it runs everything. A name ending
// in "/" is a folder. A new .md goes on one of the two lists:
// test/classify-changes.test.mjs fails while it is on neither.
export const NOT_DOCS = {
  'AGENTS.md': 'Ships in the package; init and sync copy it into every project.',
  'CLAUDE.md': 'Ships in the package; init and doctor read it.',
  'OWNERS.md': 'Ships in the package; init copies it.',
  'REVIEW.md': 'Says how a change is reviewed: the high risk tier.',
  'THIRD_PARTY.md': 'The licence notices, checked against the dependencies.',
  '.agents/skills/': 'Ships in the package; sync copies the skills into every project.',
  '.claude/skills/': 'A skill the agents run in this repository.',
  'roles/': 'Ships in the package; sync builds each agent from its role.',
  'templates/': 'Ships in the package; init copies them into a new project.',
  'memory/': 'The evals and the metrics commands read it.',
  'evals/': 'Input of the offline evals.',
  'examples/': 'The demo channel that check, render and the tests run on.',
  'assets/demo/': 'The notice that travels with the committed demo media.',
  'security/': 'An audit report that a test reads together with the code it names.',
  'test/snapshots/': 'The expected output of sync.',
  'docs/comments.md': 'A page the program or a skill sends its reader to.',
  'docs/metrics.md': 'A page the program or a skill sends its reader to.',
  'docs/render-plan.md': 'A page the program or a skill sends its reader to.',
  'docs/support.md': 'A page the program or a skill sends its reader to.',
  'docs/voice.md': 'A page the program or a skill sends its reader to; a test walks through it.',
  'docs/connectors/': 'Pages the program or a skill sends its reader to.',
};

// The tests that read a document above: they also run on the short path, with
// nothing installed. test/classify-changes.test.mjs fails if one is left out.
export const DOC_TESTS = ['test/docs-text.test.mjs', 'test/links.test.mjs'];

// "light" only when there is at least one path and every one is in the list.
export const modeOf = (paths) => (paths.length > 0 && paths.every((path) => DOCS.includes(path)) ? 'light' : 'full');

// Without rename detection a moved file is its old name deleted and its new one
// added, so both have to be documents.
export function changedPaths(base, head, cwd = process.cwd()) {
  const out = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`, '--'], { cwd, encoding: 'utf8', maxBuffer: 1 << 26 });
  return out.split('\0').filter(Boolean);
}

function main(argv) {
  if (argv[0] === '--doc-tests') {
    console.log(DOC_TESTS.join('\n'));
    return 0;
  }
  if (argv[0] === '--range' && argv[1] && argv[2]) {
    console.log(modeOf(changedPaths(argv[1], argv[2])));
    return 0;
  }
  console.error('usage: classify-changes.mjs --range <base> <head> | --doc-tests');
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = main(process.argv.slice(2));
