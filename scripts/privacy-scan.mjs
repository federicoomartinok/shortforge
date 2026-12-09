#!/usr/bin/env node
// Blocks private data from entering the repository. No network access.
//
//   node scripts/privacy-scan.mjs                  staged files (pre-commit)
//   node scripts/privacy-scan.mjs --all            all tracked files
//   node scripts/privacy-scan.mjs --message <file> a commit message (commit-msg)
//   --no-private                                   generic patterns only (CI)
//
// Findings never echo the matched text, so logs stay safe to share.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 256 * 1024 * 1024 });
let root = process.cwd();
root = git('rev-parse', '--show-toplevel').toString().trim();

const MEDIA = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|flv|wav|mp3|m4a|aac|flac|ogg|opus|jpe?g|png|gif|webp|bmp|tiff?|heic|avif|ico|svg|psd|pdf|zip|7z|rar|gz|tar)$/i;
const PLACEHOLDER = /^(<|\$|%|\{|\*|\.\.\.|…)/;

const EMAIL = /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
function emailAllowed(address) {
  const [local, domain] = address.toLowerCase().split('@');
  return /(^|\.)example\.(com|org)$/.test(domain)
    || /no-?reply/.test(local)
    || /(^|\.)noreply\./.test(domain)
    || address === 'git@github.com'; // SSH remote syntax, not a mailbox
}

const HOME_PATHS = [
  /(?:[A-Za-z]:|(?<![\w.-])\/(?:mnt\/)?[a-z])[\\/]+Users[\\/]+([^\\/\s"'`),;:|\]]+)/gi,
  /(?<![\w.-])\/(?:Users|home)\/([^\\/\s"'`),;:|\]]+)/g,
];

const SECRETS = [
  ['Anthropic API key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI API key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['Google OAuth client secret', /GOCSPX-[A-Za-z0-9_-]{20,}/],
  ['Google OAuth token', /\bya29\.[A-Za-z0-9_-]{30,}/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{30,}/],
  ['Meta access token', /\bEAA[A-Za-z0-9]{40,}/],
  ['private key block', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/],
  ['OAuth client secret', /["']?client_secret["']?\s*[:=]\s*["'](?![<${])[^"'\s]{8,}["']/i],
  ['.env secret assignment', /^\s*(?:export\s+)?[A-Z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*=["']?(?![<${"'])[^\s"']{8,}/],
];

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function loadDenyList() {
  if (args.includes('--no-private')) return [];
  const fromEnv = process.env.SHORTFORGE_DENYLIST;
  const file = resolve(root, fromEnv || '../shortforge-privado/deny.txt');
  if (!existsSync(file)) {
    if (fromEnv) {
      console.error('privacy: SHORTFORGE_DENYLIST points to a file that does not exist');
      process.exit(1);
    }
    console.error('privacy: no private deny list found, using generic patterns only');
    return [];
  }
  return readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim().normalize('NFC'))
    .filter((line) => line && !line.startsWith('#'))
    .map((term) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term)}(?![\\p{L}\\p{N}])`, 'giu'));
}

const deny = loadDenyList();

// Exact URLs the deny list may not flag, from { "exact": "https://..." } entries in
// .privacy-allowlist.json. Only that whole string is exempt: the same text
// followed by more of a URL or a name (a path, ".git", "-fork") is still checked.
let exact = [];
function loadExact(allowlist) {
  exact = allowlist.filter((e) => typeof e.exact === 'string' && /^https:\/\/[^\s/]+\/\S+$/.test(e.exact))
    .map((e) => new RegExp(`(?<![\\p{L}\\p{N}._/-])${escapeRegex(e.exact.normalize('NFC'))}(?![\\p{L}\\p{N}._/?#%~+=&@:-])`, 'gu'));
}
const unexempt = (line) => exact.reduce((out, re) => out.replace(re, (m) => ' '.repeat(m.length)), line);
const mask = (text) => deny.reduce((out, re) => out.replace(re, '***'), text.normalize('NFC'));
const findings = [];
const report = (file, line, rule) => findings.push(`${mask(file)}:${line}: ${rule}`);

function scanText(file, text) {
  text.normalize('NFC').split(/\r?\n/).forEach((line, i) => {
    const n = i + 1;
    for (const [address] of line.matchAll(EMAIL)) {
      if (!emailAllowed(address)) report(file, n, 'email address');
    }
    for (const re of HOME_PATHS) {
      for (const match of line.matchAll(re)) {
        if (!PLACEHOLDER.test(match[1])) report(file, n, 'home directory path');
      }
    }
    for (const [name, re] of SECRETS) if (re.test(line)) report(file, n, name);
    const checked = unexempt(line);
    deny.forEach((re, index) => {
      re.lastIndex = 0;
      if (re.test(checked)) report(file, n, `private deny-list entry #${index + 1}`);
    });
  });
}

const list = (...a) => git(...a).toString().split('\0').filter(Boolean);

function main() {
  const messageAt = args.indexOf('--message');
  if (messageAt !== -1) {
    const text = readFileSync(args[messageAt + 1], 'utf8').replace(/^#.*$/gm, '');
    scanText('commit message', text);
    return;
  }

  const all = args.includes('--all');
  const files = all
    ? list('ls-files', '-z')
    : list('diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z');
  // Staged mode reads the index, so what is scanned is what gets committed.
  const read = (file) => (all ? readFileSync(resolve(root, file)) : git('show', `:${file}`));

  let allowlist = [];
  try {
    allowlist = JSON.parse(readFileSync(resolve(root, '.privacy-allowlist.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') report('.privacy-allowlist.json', 1, 'allowlist is not valid JSON');
  }
  loadExact(allowlist);
  const licensed = new Set(allowlist.filter((e) => e.path && e.license).map((e) => e.path));

  for (const file of files) {
    if (all && !existsSync(resolve(root, file))) continue;
    scanText(file, file); // the path itself
    if (/(^|\/)\.env(\.(?!example$)[^/]*)?$/.test(file)) report(file, 1, '.env file');
    const content = read(file);
    const binary = content.includes(0);
    if (MEDIA.test(file) || binary) {
      if (!licensed.has(file)) {
        report(file, 1, `${binary && !MEDIA.test(file) ? 'binary' : 'media'} file without a license entry in .privacy-allowlist.json`);
      }
    }
    if (!binary) scanText(file, content.toString('utf8'));
  }
}

main();
if (findings.length) {
  console.error([...new Set(findings)].join('\n'));
  console.error(`privacy: ${new Set(findings).size} finding(s); commit blocked`);
  process.exit(1);
}
console.log('privacy: no findings');
