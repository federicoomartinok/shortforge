import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { init } from '../cli/lib/init.mjs';
import { commentsProvider } from '../providers/comments/index.mjs';
import { metricsProvider } from '../providers/metrics/index.mjs';
import { redact } from '../providers/redact.mjs';

const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
const demo = fileURLToPath(new URL('../examples/demo-channel', import.meta.url));
// Built at run time, so no credential-shaped text is committed.
const token = `ya29.${'aB3_'.repeat(20)}`;
const key = `AIza${'Zy9-'.repeat(9)}`;
const odd = 'plain-own-secret-value';

const clean = (message, ...secrets) => {
  for (const secret of secrets) assert.ok(!message.includes(secret.slice(4, 16)), message);
};
const rejects = (promise, expected, ...secrets) => assert.rejects(promise, (error) => {
  assert.match(error.message, expected);
  assert.equal(error.cause, undefined);
  clean(error.message, ...secrets);
  return true;
});

test('masking keeps at most 4 characters and the length, and leaves hashes and ids', () => {
  assert.equal(redact(token, {}), `ya29…(len ${token.length})`);
  assert.equal(redact(`key=${key}.`, {}), `key=AIza…(len ${key.length}).`);
  assert.equal(redact(`got ${odd}`, { SHORTFORGE_YOUTUBE_TOKEN: odd }), `got plai…(len ${odd.length})`);
  const plain = `${'0f'.repeat(32)} work/the-planet-where-it-may-rain-glass-2/metrics.json`;
  assert.equal(redact(plain, {}), plain);
});

test('a secret is masked even when it contains the kept path', () => {
  const dir = 'C:\\x\\ShortForge-fix-first-use-Worktree2026';
  const secret = `abc${dir}def`;
  assert.ok(!redact(secret, { SHORTFORGE_YOUTUBE_TOKEN: secret }, { keep: [dir] }).includes(dir));
});

// A paste that wrapped: fetch quotes such a header value in its own error.
test('youtube providers: a broken token or key never reaches the message', async () => {
  const wrapped = `${token.slice(0, 30)}\n${token.slice(30)}`;
  const analytics = { videoId: 'abc', since: '2026-01-01', until: '2026-01-02' };
  await rejects(metricsProvider('youtube-analytics').fetch({ ...analytics, env: { SHORTFORGE_YOUTUBE_TOKEN: wrapped } }), /could not reach/, token, token.slice(26));
  await rejects(commentsProvider('youtube').fetch({ videoId: 'abc', env: { SHORTFORGE_YOUTUBE_API_KEY: `${key}\nx` } }), /could not reach/, key);
  const throwing = () => { throw new Error(`header "Bearer ${odd}" is invalid`); };
  await rejects(metricsProvider('youtube-analytics').fetch({ ...analytics, env: { SHORTFORGE_YOUTUBE_TOKEN: odd }, fetchImpl: throwing }), /could not reach/, odd);
  const denied = () => Promise.resolve({ ok: false, status: 401, json: async () => ({ error: { status: token, message: token } }) });
  await rejects(commentsProvider('youtube').fetch({ videoId: 'abc', env: { SHORTFORGE_YOUTUBE_API_KEY: key }, fetchImpl: denied }), /401/, token, key);
});

test('file providers: a token as the whole input line, a cell, a path or the file', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-redact-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name, text) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };
  const options = { platform: 'youtube', takenAt: '2026-01-01', env: {} };
  await rejects(metricsProvider('file').fetch({ ...options, path: file('a.csv', `views\n${token}\n`) }), /ya29…\(len \d+\)/, token);
  await rejects(metricsProvider('file').fetch({ ...options, path: file('b.json', token) }), /not valid JSON/, token);
  await rejects(commentsProvider('file').fetch({ ...options, path: file('c.json', key) }), /not valid JSON/, key);
  await rejects(metricsProvider('file').fetch({ ...options, path: join(dir, `${token}.csv`) }), /ENOENT/, token);
  await rejects(commentsProvider('file').fetch({ ...options, path: join(dir, token) }), /\.csv or \.json|ENOENT/, token);
  for (const name of ['tiktok', 'meta']) {
    await rejects(metricsProvider(name).fetch({ env: {} }), /is a stub/);
    await rejects(commentsProvider(name).fetch({ env: {} }), /is a stub/);
  }
});

// A worktree folder can be long and mix cases and digits: it is a path, not a secret.
test('the installation path is shown whole in doctor and --help, however long a folder in it', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'sf-long-'));
  const installation = join(base, 'ShortForge-fix-first-use-Worktree2026');
  symlinkSync(fileURLToPath(new URL('..', import.meta.url)), installation, process.platform === 'win32' ? 'junction' : 'dir');
  t.after(() => {
    if (process.platform === 'win32') rmdirSync(installation); else unlinkSync(installation);
    rmSync(base, { recursive: true, force: true });
  });
  const project = join(base, 'project');
  init(project);
  // The flags make Node keep the long path instead of resolving it to the real folder.
  const run = (...args) => spawnSync(process.execPath,
    ['--preserve-symlinks', '--preserve-symlinks-main', join(installation, 'cli', 'index.mjs'), ...args], { encoding: 'utf8' });

  const help = run('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.ok(help.stdout.includes(join(installation, 'docs', 'voice.md')), help.stdout);

  const doctor = run('doctor', '--dir', project);
  assert.ok(doctor.stdout.includes(`shortforge: ${installation}`), doctor.stdout);

  // In JSON the backslashes are escaped, so the path must be kept in that form too.
  const json = run('doctor', '--dir', project, '--json');
  assert.ok(json.stdout.includes(JSON.stringify(installation).slice(1, -1)), json.stdout);
});

test('the command line masks a token pasted where something else goes', () => {
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args, '--dir', demo], { encoding: 'utf8' });
    assert.equal(result.status, 1, args.join(' '));
    clean(result.stdout + result.stderr, token, key);
    return result.stdout + result.stderr;
  };
  assert.match(run(token), /unknown command "ya29…\(len \d+\)"/);
  run('metrics', 'import', token);
  run('metrics', 'import', 'x.csv', '--provider', token);
  run('comments', 'triage', 'x.csv', '--provider', key);
  run('metrics', 'import', 'examples.csv', `--${token}`);
  run('metrics', 'learn', token);
  run('comments', 'triage', 'exports/comments.csv', '--id', key);
});
