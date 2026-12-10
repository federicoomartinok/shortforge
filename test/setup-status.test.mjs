// "doctor" says where the YouTube setup stands, offline by default, and never a
// secret; "check" rejects credentials left in the project.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logAction } from '../cli/lib/actions.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { youtubeStatus } from '../cli/lib/setup-status.mjs';
import { youtubeAt } from '../providers/social/youtube.mjs';
import { mockGoogle } from './fixtures/youtube/google-mock.mjs';

const mock = await mockGoogle();
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-setup-'))) - 1];
after(() => {
  mock.close();
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const yt = youtubeAt({ base: mock.url });
const secret = `not-a-real-secret-${randomBytes(4).toString('hex')}`;
const memoryStore = (record, { locked = false } = {}) => ({
  load: async () => {
    if (locked) throw new Error('youtube is in the keychain, which cannot be read');
    return record;
  },
});
const status = (record, options = {}) => {
  const root = options.root ?? temp();
  const env = { SHORTFORGE_HOME: temp(), ...options.env };
  return youtubeStatus(root, { env, store: memoryStore(record, options), provider: yt, ...options.extra });
};
const recent = new Date(Date.now() - 60_000).toISOString();
const connection = (change = {}) => {
  const refreshToken = `refresh-${randomBytes(8).toString('hex')}`;
  mock.refreshTokens.set(refreshToken, 'scopes');
  mock.issued.push(refreshToken);
  return { refreshToken, clientId: 'demo-client', clientSecret: secret, account: 'Demo Channel', levels: ['publish'], connectedAt: recent, ...change };
};

test('stages before connecting: no client, then a client ID set', async () => {
  assert.equal((await status(null)).stage, 'no-client');
  assert.equal((await status(null)).step, 1);
  const ready = await status(null, { env: { SHORTFORGE_YOUTUBE_CLIENT_ID: 'demo-client' } });
  assert.equal(ready.stage, 'client-ready');
  assert.equal(ready.step, 5);
  assert.equal(ready.clientIdSet, true);
  assert.ok(!JSON.stringify(ready).includes('demo-client'), 'the client ID itself is not shown');
  assert.equal((await status(null, { locked: true })).stage, 'keychain-locked');
});

test('connected: account, permissions and dates, and no secret', async () => {
  const record = connection();
  const result = await status(record);
  assert.equal(result.stage, 'connected');
  assert.equal(result.account, 'Demo Channel');
  assert.deepEqual(result.levels, ['publish']);
  const text = JSON.stringify(result);
  for (const value of [record.refreshToken, secret]) assert.ok(!text.includes(value));
});

test('a refusal in the last run, or online, says token-refused', async () => {
  const root = temp();
  mkdirSync(join(root, 'memory'), { recursive: true });
  logAction(root, { who: 'scheduler', action: 'publish', network: 'youtube', id: 'a', result: 'waiting', detail: 'Google refused the stored YouTube connection (invalid_grant): ...' });
  assert.equal((await status(connection(), { root })).stage, 'token-refused');

  const revoked = connection();
  mock.refreshTokens.delete(revoked.refreshToken);
  assert.equal((await status(revoked)).stage, 'connected', 'offline it cannot know');
  const online = await status(revoked, { extra: { online: true } });
  assert.equal(online.stage, 'token-refused');
  assert.equal((await status(connection(), { extra: { online: true } })).detail, 'the token works');
});

test('an old connection may have expired in Testing; a quota cap is reported', async () => {
  const old = connection({ connectedAt: new Date(Date.now() - 8 * 24 * 60 * 60_000).toISOString() });
  assert.equal((await status(old)).stage, 'token-may-have-expired');
  assert.equal((await status(old, { extra: { online: true } })).stage, 'connected');

  const capped = await status(connection(), { env: { SHORTFORGE_YOUTUBE_UPLOAD_CAP: '0' } });
  assert.equal(capped.stage, 'quota-cap-reached');
  assert.deepEqual(capped.quota.caps, { units: 10000, uploads: 0 });
});

test('check rejects a credential left in an item or in memory, without repeating it', () => {
  const root = temp();
  mkdirSync(join(root, 'work', 'a'), { recursive: true });
  mkdirSync(join(root, 'memory'), { recursive: true });
  const fake = `GOCSPX-${randomBytes(21).toString('base64url')}`;
  writeFileSync(join(root, 'work', 'a', 'state.json'), JSON.stringify({ id: 'a', step: 'idea', owner: null, blocked: `use ${fake}`, updatedAt: recent, evidence: { step: 'idea', kind: 'check', ref: 'x' } }));
  writeFileSync(join(root, 'memory', 'notes.md'), `token ya29.${randomBytes(30).toString('base64url')}\n`);
  const { errors } = checkWork(root);
  assert.ok(errors.some((e) => /^work\/a\/state\.json: holds what looks like a Google OAuth client secret/.test(e)), errors.join('\n'));
  assert.ok(errors.some((e) => /^memory\/notes\.md: holds what looks like a Google access token/.test(e)));
  assert.ok(!errors.join('\n').includes(fake));
});

test('a corrupt quota file is its own stage, not a cap', async () => {
  const home = temp();
  writeFileSync(join(home, 'quota-youtube.json'), '{not json');
  const result = await status(connection(), { env: { SHORTFORGE_HOME: home } });
  assert.equal(result.stage, 'quota-unreadable');
  assert.match(result.detail, /cannot read/);
});

test('online: a refresh token Google rotates is saved at once, under the lock', async () => {
  const record = connection();
  const saved = [];
  const env = { SHORTFORGE_HOME: temp() };
  const store = { load: async () => record, save: async (network, value) => saved.push([network, value]) };
  mock.rotate = true;
  try {
    const result = await youtubeStatus(temp(), { env, store, provider: yt, online: true });
    assert.equal(result.stage, 'connected');
  } finally {
    mock.rotate = false;
  }
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 'youtube');
  assert.notEqual(saved[0][1].refreshToken, record.refreshToken);
  assert.equal(saved[0][1].account, 'Demo Channel');
});

// Built at run time, so no credential-shaped value sits in this file.
const shaped = {
  clientSecret: () => `GOCSPX-${randomBytes(21).toString('base64url')}`,
  accessToken: () => `ya29.${randomBytes(30).toString('base64url')}`,
  refreshToken: () => `1//0${randomBytes(30).toString('base64url')}`,
  randomValue: () => `Ab9${randomBytes(24).toString('base64url')}Zz1`,
};
const project = (files) => {
  const root = temp();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkWork(root).errors.filter((e) => /looks like/.test(e));
};

test('check finds credentials in subfolders, channel/, .env and backup files', () => {
  const values = {
    'memory/sessions/x.md': `pasted: ${shaped.clientSecret()}`,
    'channel/profile.md': `access ${shaped.accessToken()}`,
    'work/a/notes/n.md': `refresh ${shaped.refreshToken()}`,
    'work/a/idea.json.bak': `{"blocked": "${shaped.clientSecret()}"}`,
    'memory/.env': `YOUTUBE_CLIENT_SECRET=${shaped.randomValue()}\n`,
    'channel/platforms/keys.yaml': `token: ${shaped.randomValue()}\n`,
  };
  const errors = project(values);
  for (const file of Object.keys(values)) {
    assert.ok(errors.some((e) => e.startsWith(`${file}: holds what looks like`)), `${file} not flagged:\n${errors.join('\n')}`);
  }
  for (const text of Object.values(values)) {
    const value = text.match(/(GOCSPX-|ya29\.|1\/\/0|Ab9)[\w-]+/)[0];
    assert.ok(!errors.join('\n').includes(value), 'the value is never repeated');
  }
  assert.ok(errors.some((e) => /^memory\/\.env: holds what looks like a secret value/.test(e)));
});

test('check does not flag notes that only name a credential field', () => {
  const errors = project({
    'memory/decisions.md': 'client_secret: required for desktop clients\nuse client_secret=your-secret-here\n',
    'channel/profile.md': 'The token: kept in the system keychain. refresh_token = <from connect>\n',
    'work/a/notes/n.md': 'commit sha: 3f2a9c1e7b4d6f8a0c2e4b6d8f0a1c3e5b7d9f1a\napi_key: ${SHORTFORGE_API_KEY}\npassword = correct-horse-battery-staple\n',
    'memory/.env.example': 'SHORTFORGE_YOUTUBE_CLIENT_SECRET=\nSHORTFORGE_YOUTUBE_CLIENT_ID=your-client-id-here\n',
    'work/a/frame.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0x47, 0x4f, 0x43, 0x53]),
  });
  assert.deepEqual(errors, []);
});
