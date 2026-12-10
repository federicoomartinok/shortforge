#!/usr/bin/env node
// Classifies a pull request by the paths it changes, with .github/review-policy.yml.
// Advisory: it writes one line to the job summary and labels the PR risk:high,
// risk:medium or risk:low. When the token cannot label (a fork's PR), it only
// writes the summary. It fails only when it cannot classify.
//
// In CI this file and the policy come from the BASE branch, in a job that runs
// nothing from the PR (the "risk-label" job in ci.yml), so a PR cannot change
// how it is classified. It imports nothing outside Node, so no `npm ci` runs.
//   node scripts/risk-tier.mjs --files <tsv> [--label]   status, path, old path per line (from the GitHub API)
//   node scripts/risk-tier.mjs --range <base> <head>     from git, for a local look
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TIERS = ['low', 'medium', 'high'];
const LABELS = TIERS.map((t) => `risk:${t}`);
// Whatever the policy says: a PR that changes how PRs are classified is high.
export const SELF = ['.github/review-policy.yml', 'scripts/risk-tier.mjs'];

/** "*" is any run except "/", "**" any run including "/". */
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      out += '.*';
      i += 1;
      if (glob[i + 1] === '/') i += 1;
    } else if (c === '*') out += '[^/]*';
    else out += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

const KEYS = ['high', 'low', 'lowWhenAdded', 'default'];

/**
 * The policy's own small format, read without a YAML library: comments,
 * `key:` followed by `  - glob` lines, and `default: <tier>`.
 */
export function parsePolicy(text) {
  const data = {};
  let list = null;
  for (const [n, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.replace(/(^|\s)#.*$/, '').trimEnd();
    if (!line.trim()) continue;
    const item = line.match(/^\s+-\s+(.+)$/);
    if (item) {
      if (!list) throw new Error(`review-policy.yml line ${n + 1}: a list item outside a list`);
      list.push(item[1].trim().replace(/^(['"])(.*)\1$/, '$2'));
      continue;
    }
    const pair = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (!pair) throw new Error(`review-policy.yml line ${n + 1}: expected "key:" or "  - glob"`);
    const [, key, value] = pair;
    if (!KEYS.includes(key)) throw new Error(`review-policy.yml: unknown key ${key}`);
    if (key === 'default') {
      data.default = value.trim();
      list = null;
    } else {
      if (value.trim()) throw new Error(`review-policy.yml: "${key}" must be a list of globs`);
      data[key] = list = [];
    }
  }
  return data;
}

export function loadPolicy(text) {
  const data = parsePolicy(text);
  const fallback = data.default ?? 'medium';
  if (!TIERS.includes(fallback)) throw new Error(`review-policy.yml: default must be one of ${TIERS.join(', ')}`);
  const compile = (list) => (list ?? []).map(globToRegExp);
  return { high: compile(data.high), low: compile(data.low), lowWhenAdded: compile(data.lowWhenAdded), fallback };
}

/** The tier of one changed file. status: A (added), M, D, or another git letter. */
export function tierOf({ status, path }, policy) {
  const matches = (list) => list.some((re) => re.test(path));
  if (SELF.includes(path) || matches(policy.high)) return 'high';
  if (matches(policy.low)) return 'low';
  if (status === 'A' && matches(policy.lowWhenAdded)) return 'low';
  return policy.fallback;
}

/** The PR's tier is its highest file's. No files: low. */
export function classify(files, policy) {
  const tiers = files.map((f) => ({ ...f, tier: tierOf(f, policy) }));
  const rank = (t) => TIERS.indexOf(t);
  const tier = tiers.reduce((top, f) => (rank(f.tier) > rank(top) ? f.tier : top), 'low');
  return { tier, files: tiers, deciding: tiers.filter((f) => f.tier === tier).map((f) => f.path) };
}

/** `git -c core.quotePath=false diff --name-status` lines; a rename deletes the old path and adds the new. */
export function parseNameStatus(text) {
  return text.split('\n').filter(Boolean).flatMap((line) => {
    const [code, first, second] = line.split('\t');
    const status = code[0];
    if ((status === 'R' || status === 'C') && second) {
      return status === 'R' ? [{ status: 'D', path: first }, { status: 'A', path: second }] : [{ status: 'A', path: second }];
    }
    return [{ status, path: first }];
  });
}

// GitHub's file statuses -> git letters.
const API_STATUS = { added: 'A', removed: 'D', modified: 'M', changed: 'M', unchanged: 'M', copied: 'A' };

/** Lines of "status<TAB>filename<TAB>previous_filename" from the pulls/N/files API. */
export function parseApiFiles(text) {
  return text.split('\n').filter((l) => l.trim()).flatMap((line) => {
    const [status, path, previous] = line.replace(/\r$/, '').split('\t');
    if (status === 'renamed') return [...(previous ? [{ status: 'D', path: previous }] : []), { status: 'A', path }];
    return [{ status: API_STATUS[status] ?? 'M', path }];
  });
}

export function summaryLine({ tier, files, deciding }) {
  const shown = deciding.slice(0, 3).join(', ') + (deciding.length > 3 ? `, and ${deciding.length - 3} more` : '');
  const why = files.length ? `${files.length} file(s); ${tier} because of ${shown}` : 'no files changed';
  return `Risk: ${tier} (${why}). Advisory; what it needs before merging: CONTRIBUTING.md, "Risk tiers".`;
}

// Labels the PR. Returns null on success, or why it could not.
async function label(tier, env = process.env) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, PR_NUMBER: number } = env;
  if (!token || !repo || !number) return 'no token, repository or PR number';
  const api = `${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${repo}/issues/${number}/labels`;
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  const add = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ labels: [`risk:${tier}`] }) });
  if (!add.ok) return `GitHub answered ${add.status} (a fork's token cannot label)`;
  for (const other of LABELS.filter((l) => l !== `risk:${tier}`)) {
    // 404: it was not there.
    await fetch(`${api}/${encodeURIComponent(other)}`, { method: 'DELETE', headers }).catch(() => {});
  }
  return null;
}

async function main(argv) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const policy = loadPolicy(readFileSync(new URL('../.github/review-policy.yml', import.meta.url), 'utf8'));
  let files;
  const fromApi = argv.indexOf('--files');
  const range = argv.indexOf('--range');
  if (fromApi >= 0 && argv[fromApi + 1]) files = parseApiFiles(readFileSync(argv[fromApi + 1], 'utf8'));
  else if (range >= 0 && argv[range + 1] && argv[range + 2]) {
    const diff = execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-status', '-M', `${argv[range + 1]}...${argv[range + 2]}`], { cwd: root, encoding: 'utf8' });
    files = parseNameStatus(diff);
  } else throw new Error('usage: risk-tier.mjs --files <tsv> [--label] | --range <base> <head>');
  const result = classify(files, policy);
  const line = summaryLine(result);
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  if (argv.includes('--label')) {
    let problem;
    try {
      problem = await label(result.tier);
    } catch (error) {
      problem = error.message;
    }
    if (problem) console.log(`not labelled: ${problem}; the summary line stands`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`risk-tier: ${error.message}`);
    process.exitCode = 1;
  });
}
