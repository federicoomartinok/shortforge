// Fixtures are assembled from fragments at test time, so this file holds
// nothing the scanner would flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scanner = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'privacy-scan.mjs');
const join_ = (...parts) => parts.join('');

const email = join_('jane.roe', '@', 'mailhost', '.net');
const winHome = join_('C:', '\\Users\\', 'jroe', '\\clips');
const unixHome = join_('/ho', 'me/', 'jroe/clips');
const token = join_('gh', 'p_', 'a1B2'.repeat(9));
const keyBlock = join_('-----BEGIN RSA ', 'PRIVATE KEY-----');
const envLine = join_('API_', 'KEY=', 'q9w8e7r6t5y4');
const denyWord = 'zorblat';

function scan(files, { args = [], deny = [`# comment`, denyWord] } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'sf-scan-'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  const denyFile = join(base, 'deny.txt');
  writeFileSync(denyFile, deny.join('\n'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    writeFileSync(join(repo, name), content);
  }
  execFileSync('git', ['add', '-A', '-f'], { cwd: repo });
  const result = spawnSync(process.execPath, [scanner, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, SHORTFORGE_DENYLIST: denyFile },
  });
  rmSync(base, { recursive: true, force: true });
  return { status: result.status, output: result.stdout + result.stderr };
}

const planted = {
  'email address': email,
  'Windows home path': winHome,
  'Unix home path': unixHome,
  'token': token,
  'private key block': keyBlock,
  '.env assignment': envLine,
  'deny-list word': `made by ${denyWord.toUpperCase()}.`,
};

for (const [label, value] of Object.entries(planted)) {
  for (const args of [[], ['--all']]) {
    test(`blocks a planted ${label} (${args[0] ?? 'staged'})`, () => {
      const { status, output } = scan({ 'notes.md': `ok\n${value}\n` }, { args });
      assert.equal(status, 1, output);
      assert.match(output, /notes\.md:2: /);
      assert.ok(!output.includes(value), 'output must not echo the match');
    });
  }
}

test('lets clean files and allowed forms pass', () => {
  const { status, output } = scan({
    'a.md': [
      join_('someone', '@', 'example.com'),
      join_('123+bot', '@', 'users.noreply.github.com'),
      join_('noreply', '@', 'service.io'),
      'C:\\Users\\<user>\\videos and /home/<user>/videos and /Users/$USER',
      'https://site.test/home/page',
      `${denyWord}ification is a longer word, so is pre${denyWord}`,
      'uses: actions/checkout@v4',
      'API_KEY=<your-key>',
    ].join('\n'),
  });
  assert.equal(status, 0, output);
});

test('masks a deny-list word that appears in a file name', () => {
  const { status, output } = scan({ [`${denyWord}.md`]: 'x' });
  assert.equal(status, 1);
  assert.ok(!output.includes(denyWord), output);
});

test('blocks media and binary files unless the allowlist gives a license', () => {
  assert.equal(scan({ 'clip.mp4': 'x' }).status, 1);
  assert.equal(scan({ 'blob.dat': Buffer.from([1, 0, 2]) }).status, 1);
  const allow = (entry) => scan({ 'clip.mp4': 'x', '.privacy-allowlist.json': JSON.stringify([entry]) }).status;
  assert.equal(allow({ path: 'clip.mp4' }), 1);
  assert.equal(allow({ path: 'clip.mp4', license: 'CC0-1.0' }), 0);
});

test('blocks a .env file and allows .env.example', () => {
  assert.equal(scan({ '.env': 'A=1' }).status, 1);
  assert.equal(scan({ '.env.example': 'A=' }).status, 0);
});

test('--no-private skips the deny list', () => {
  assert.equal(scan({ 'a.md': denyWord }, { args: ['--no-private'] }).status, 0);
});

test('scans commit messages', () => {
  assert.equal(scan({ msg: `fix for ${denyWord}` }, { args: ['--message', 'msg'] }).status, 1);
  assert.equal(scan({ msg: 'fix a typo' }, { args: ['--message', 'msg'] }).status, 0);
});

test('an exact URL allow exempts only that URL, never other paths or accounts', () => {
  const url = `https://github.com/${denyWord}/shortforge`;
  const allowlist = JSON.stringify([{ exact: url, reason: 'clone URL' }]);
  const run = (line, entry = allowlist) => scan({ 'notes.md': `ok\n${line}\n`, '.privacy-allowlist.json': entry }, { args: ['--all'] });
  // Passes: the exact URL, alone or in a command or a link.
  for (const line of [url, `git clone ${url}`, `[repo](${url})`, `"${url}"`]) {
    const { status, output } = run(line);
    assert.equal(status, 0, `${line}: ${output}`);
  }
  // Still flagged: any other path, suffix, account or host, and the bare handle.
  for (const line of [
    `${url}/releases/x.mp4`, `${url}.git`, `${url}-fork`, `${url}?tab=readme`,
    `https://github.com/${denyWord}/other`, `https://github.com/${denyWord}`,
    `https://gitlab.com/${denyWord}/shortforge`, `made by ${denyWord}`, `${url} and ${denyWord}`,
  ]) {
    const { status, output } = run(line);
    assert.equal(status, 1, `${line} should be flagged`);
    assert.match(output, /notes\.md:2: private deny-list entry/);
  }
  // An entry that is not a full URL allows nothing.
  assert.equal(run(denyWord, JSON.stringify([{ exact: denyWord }])).status, 1);
});

test('the address of the shorts-engine file is allowed, and the account in it is not', () => {
  const allowlist = readFileSync(new URL('../.privacy-allowlist.json', import.meta.url), 'utf8');
  const { optionalDependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const url = optionalDependencies['shorts-engine'];
  const { origin, pathname } = new URL(url);
  const [version] = url.match(/\d+\.\d+\.\d+/);
  const account = pathname.split('/')[1];
  const engine = `${origin}/${account}/shorts-engine`;
  assert.ok(JSON.parse(allowlist).some((entry) => entry.exact === url && entry.reason), 'an exact entry with its reason');
  const run = (line) => scan({ 'package.json': `{\n${line}\n}\n`, '.privacy-allowlist.json': allowlist }, { args: ['--all'], deny: [account] });
  const passes = run(`"shorts-engine": "${url}"`);
  assert.equal(passes.status, 0, passes.output);
  for (const line of [
    account, `by ${account}`, `${url} by ${account}`, `${origin}/${account}`, engine, `${engine}/releases`,
    url.replaceAll(version, `${version}1`), `${url}.sig`, `${url}?raw=1`, url.replace('https:', 'http:'),
    `https://codeload.github.com/${account}/shorts-engine/tar.gz/main`,
  ]) {
    const { status, output } = run(line);
    assert.equal(status, 1, 'another address or the account alone should be flagged');
    assert.match(output, /package\.json:2: private deny-list entry/);
  }
});

test('the two addresses of the CI badge are allowed, and no other of the same account', () => {
  const allowlist = readFileSync(new URL('../.privacy-allowlist.json', import.meta.url), 'utf8');
  const badge = JSON.parse(allowlist).filter((entry) => entry.exact?.includes('/actions/'));
  assert.equal(badge.length, 2);
  assert.ok(badge.every((entry) => entry.reason), 'each with its reason');
  const [image, link] = badge.map((entry) => entry.exact);
  const [workflow] = link.split('?');
  assert.deepEqual([image, link], [`${workflow}/badge.svg?branch=main`, `${workflow}?query=branch%3Amain`]);
  const { origin, pathname } = new URL(workflow);
  const account = pathname.split('/')[1];
  const repository = `${origin}/${account}/shortforge`;
  assert.equal(workflow, `${repository}/actions/workflows/ci.yml`);
  const run = (line) => scan({ 'notes.md': `ok\n${line}\n`, '.privacy-allowlist.json': allowlist }, { args: ['--all'], deny: [account] });
  const passes = run(`[![CI](${image})](${link})`);
  assert.equal(passes.status, 0, passes.output);
  for (const line of [
    account, `[![CI](${image})](${link}) by ${account}`, workflow, `${workflow}/badge.svg`, `${repository}/actions`,
    `${image}&event=push`, `${link}+x`, image.replace('branch=main', 'branch=other'), image.replace('ci.yml', 'other.yml'),
    link.replace('/shortforge/', '/other/'), image.replace('https:', 'http:'), image.replace('github.com', 'example.com'),
  ]) {
    const { status, output } = run(line);
    assert.equal(status, 1, 'another address or the account alone should be flagged');
    assert.match(output, /notes\.md:2: private deny-list entry/);
  }
});
