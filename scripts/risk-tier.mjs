#!/usr/bin/env node
// Classifies a pull request by the paths it changes, with .github/review-policy.yml.
// Advisory: it writes one line to the job summary and labels the PR risk:high,
// risk:medium or risk:low. When the token cannot label (a fork's PR), it only
// writes the summary. It fails only when it cannot classify.
//   node scripts/risk-tier.mjs --range <base> <head> [--label]
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const TIERS = ['low', 'medium', 'high'];
const LABELS = TIERS.map((t) => `risk:${t}`);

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

export function loadPolicy(text) {
  const data = parse(text) ?? {};
  for (const key of ['high', 'low', 'lowWhenAdded']) {
    if (data[key] !== undefined && !(Array.isArray(data[key]) && data[key].every((g) => typeof g === 'string'))) {
      throw new Error(`review-policy.yml: "${key}" must be a list of globs`);
    }
  }
  const extra = Object.keys(data).filter((k) => !['high', 'low', 'lowWhenAdded', 'default'].includes(k));
  if (extra.length) throw new Error(`review-policy.yml: unknown key(s) ${extra.join(', ')}`);
  const fallback = data.default ?? 'medium';
  if (!TIERS.includes(fallback)) throw new Error(`review-policy.yml: default must be one of ${TIERS.join(', ')}`);
  const compile = (list) => (list ?? []).map(globToRegExp);
  return { high: compile(data.high), low: compile(data.low), lowWhenAdded: compile(data.lowWhenAdded), fallback };
}

/** The tier of one changed file. status: A (added), M, D, or another git letter. */
export function tierOf({ status, path }, policy) {
  const matches = (list) => list.some((re) => re.test(path));
  if (matches(policy.high)) return 'high';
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

/** `git diff --name-status` lines -> [{ status, path }]; a rename deletes the old path and adds the new. */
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

export function summaryLine({ tier, files, deciding }) {
  const shown = deciding.slice(0, 3).join(', ') + (deciding.length > 3 ? `, and ${deciding.length - 3} more` : '');
  const why = files.length ? `${files.length} file(s); ${tier} because of ${shown}` : 'no files changed';
  return `Risk: ${tier} (${why}). Advisory; what it needs before merging: CONTRIBUTING.md, "Risk tiers".`;
}

// Labels the PR. Returns null on success, or why it could not.
async function label(tier, env = process.env) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_EVENT_PATH: event } = env;
  if (!token || !repo || !event) return 'no token, repository or event';
  const number = JSON.parse(readFileSync(event, 'utf8')).pull_request?.number;
  if (!number) return 'not a pull request';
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
  const at = argv.indexOf('--range');
  if (at < 0 || !argv[at + 1] || !argv[at + 2]) throw new Error('usage: risk-tier.mjs --range <base> <head> [--label]');
  const [base, head] = [argv[at + 1], argv[at + 2]];
  const root = fileURLToPath(new URL('..', import.meta.url));
  const policy = loadPolicy(readFileSync(new URL('../.github/review-policy.yml', import.meta.url), 'utf8'));
  const diff = execFileSync('git', ['diff', '--name-status', '-M', `${base}...${head}`], { cwd: root, encoding: 'utf8' });
  const result = classify(parseNameStatus(diff), policy);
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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`risk-tier: ${error.message}`);
    process.exitCode = 1;
  });
}
