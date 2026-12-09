#!/usr/bin/env node
// Rejects commits that credit an AI as co-author. No network access.
//
//   node scripts/check-trailers.mjs --message <file>      one commit message (commit-msg)
//   node scripts/check-trailers.mjs --range <base> <head> every commit in base..head (CI)
//
// A base of all zeros (a new branch) or one git does not know (history rewritten
// by a force push) checks only <head>, with a warning.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TRAILER = /^\s*co-authored-by\s*:(.*)$/i;
const AI = /claude|anthropic/i; // also covers noreply@anthropic.com

// Returns the offending lines of one message, trimmed.
export function findAiTrailers(message) {
  return message
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('#'))
    .filter((line) => {
      const match = TRAILER.exec(line);
      return match && AI.test(match[1]);
    })
    .map((line) => line.trim());
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

function known(sha) {
  try {
    git('cat-file', '-e', `${sha}^{commit}`);
    return true;
  } catch {
    return false;
  }
}

// [{ sha, message }] for base..head, or head alone when base is unusable.
function commitsIn(base, head) {
  let range = [`${base}..${head}`];
  if (!base || /^0+$/.test(base) || !known(base)) {
    console.error(`trailers: base ${base || '(none)'} is not a known commit, checking ${head} only`);
    range = ['-1', head];
  }
  return git('log', '--format=%H%x00%B%x1e', ...range)
    .split('\x1e')
    .map((entry) => entry.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((entry) => {
      const [sha, message = ''] = entry.split('\0');
      return { sha, message };
    });
}

function main(args) {
  let commits;
  const messageAt = args.indexOf('--message');
  const rangeAt = args.indexOf('--range');
  if (messageAt !== -1 && args[messageAt + 1]) {
    commits = [{ sha: 'commit message', message: readFileSync(args[messageAt + 1], 'utf8') }];
  } else if (rangeAt !== -1 && args[rangeAt + 2]) {
    commits = commitsIn(args[rangeAt + 1], args[rangeAt + 2]);
  } else {
    console.error('usage: check-trailers.mjs --message <file> | --range <base> <head>');
    return 2;
  }
  let found = 0;
  for (const { sha, message } of commits) {
    for (const line of findAiTrailers(message)) {
      console.error(`trailers: ${sha}: ${line}`);
      found++;
    }
  }
  if (found) {
    console.error(`trailers: ${found} AI co-author trailer(s). Remove them (git commit --amend or rebase).`);
    return 1;
  }
  console.log(`trailers: ${commits.length} commit(s) checked, no AI co-author trailers`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
