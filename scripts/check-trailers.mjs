#!/usr/bin/env node
// Rejects commits that credit an AI as co-author. No network access.
//
//   node scripts/check-trailers.mjs --message <file>      one commit message (commit-msg)
//   node scripts/check-trailers.mjs --range <base> <head> every commit in base..head (CI)
//   --label <name>                                        names the --message text (e.g. PR body)
//
// A base of all zeros (a new branch) or one git does not know (history rewritten
// by a force push) checks only <head>, with a warning.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TRAILER = /^\s*co-authored-by\s*:(.*)$/i;
// Known assistants, by the names and addresses their tools write. A bare
// "Claude" counts only with no surname, or followed by a model or product name,
// so a human co-author called Claude Dupont passes.
const AI = new RegExp([
  /anthropic/, // also noreply@anthropic.com
  /\bclaude\s*(?:<|$)/,
  /\bclaude[\s-]+(?:opus|sonnet|haiku|fable|code|\d)/,
  /openai|chatgpt|\bcodex\b|\bcopilot\b|\bgemini\b/,
  /cursor\s*agent|cursoragent@|devin-ai/,
].map((re) => re.source).join('|'), 'i');
// The footer Claude Code adds to PR bodies and commit messages.
const FOOTER = /generated with \[?claude code\b/i;

// Returns the offending lines of one message, trimmed: AI co-author trailers
// and the Claude Code footer.
export function findAiTrailers(message) {
  return message
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('#'))
    .filter((line) => {
      const match = TRAILER.exec(line);
      return (match && AI.test(match[1])) || FOOTER.test(line);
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
    const labelAt = args.indexOf('--label');
    const label = labelAt !== -1 && args[labelAt + 1] ? args[labelAt + 1] : 'commit message';
    commits = [{ sha: label, message: readFileSync(args[messageAt + 1], 'utf8') }];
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
    console.error(`trailers: ${found} AI co-author trailer(s) or footer(s). Remove them (amend or reword the commit, or edit the PR body).`);
    return 1;
  }
  console.log(`trailers: ${commits.length} commit(s) checked, no AI co-author trailers or footers`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
