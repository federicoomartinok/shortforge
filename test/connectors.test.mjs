// connect, refresh, revoke, permissions and token storage, against a local mock.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, connections, disconnect } from '../cli/lib/connect.mjs';
import { redact } from '../providers/redact.mjs';
import { checkUrl } from '../providers/social/http.mjs';
import fake from '../providers/social/fake.mjs';
import { authorize } from '../providers/social/oauth.mjs';
import { tokenStore } from '../providers/social/store.mjs';
import { mockNetwork } from './fixtures/oauth/mock-server.mjs';

const mock = await mockNetwork();
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-connect-'))) - 1];
after(() => {
  mock.close();
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => Object.assign(mock, { clientSecret: null, grant: (asked) => asked, rotate: false, fail: {} }));

// The tests never touch the real keychain.
const memoryKeyring = () => {
  const entries = new Map();
  return { entries, load: async () => ({ get: (a) => entries.get(a) ?? null, set: (a, b) => entries.set(a, b), delete: (a) => entries.delete(a) }) };
};
const noKeyring = async () => { throw new Error('no secret service'); };

function setup({ keyring = memoryKeyring(), env = {} } = {}) {
  const root = temp();
  const warnings = [];
  const full = { SHORTFORGE_HOME: temp(), SHORTFORGE_FAKE_URL: mock.url, SHORTFORGE_FAKE_CLIENT_ID: 'demo-client', ...env };
  const store = tokenStore({ env: full, projectDir: root, keyring: keyring.load ?? keyring, warn: (m) => warnings.push(m) });
  const options = { env: full, store, open: browser, ask: async (q) => assert.fail(`asked: ${q}`) };
  return { root, env: full, store, keyring, warnings, options };
}

// The "browser": it follows the provider's redirect back to the loopback port.
const browser = async (url) => { await (await fetch(url)).text(); };
const log = (root) => readFileSync(join(root, 'memory', 'actions.log'), 'utf8');
const noSecrets = (text) => {
  for (const secret of mock.issued) assert.ok(!text.includes(secret), `a token appears in: ${text}`);
};
const asked = () => mock.requests.filter((r) => r.path === '/authorize').at(-1).query;

test('connect uses PKCE and a loopback redirect, and keeps only the refresh token', async () => {
  const { root, keyring, options } = setup();
  const result = await connect(root, 'fake', { ...options, allow: 'read,publish' });
  assert.deepEqual(result, { account: 'Demo Channel', levels: ['read', 'publish'], missing: [], where: 'keychain' });
  assert.match(asked().get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal(asked().get('code_challenge_method'), 'S256');
  const stored = JSON.parse(keyring.entries.get('fake').toString('utf8'));
  assert.deepEqual(Object.keys(stored).sort(), ['account', 'clientId', 'connectedAt', 'levels', 'refreshToken']);
  assert.ok(mock.refreshTokens.has(stored.refreshToken));
  noSecrets(log(root));
});

test('only the scopes of the chosen permissions are requested', async () => {
  for (const [allow, scope] of [['read', 'fake.read'], ['publish', 'fake.upload'], ['reply,read', 'fake.read fake.comment']]) {
    const { root, options } = setup();
    await connect(root, 'fake', { ...options, allow });
    assert.equal(asked().get('scope'), scope);
  }
});

test('no permissions or an unknown one: nothing is opened', async () => {
  const { root, options } = setup();
  const open = () => assert.fail('opened a browser');
  await assert.rejects(connect(root, 'fake', { ...options, allow: '', open }), /choose the permissions/);
  await assert.rejects(connect(root, 'fake', { ...options, allow: 'admin', open }), /unknown permission/);
});

test('more scopes than asked: revoked and not stored; fewer: recorded as such', async () => {
  const wide = setup();
  mock.grant = (scope) => `${scope} fake.delete`;
  await assert.rejects(connect(wide.root, 'fake', { ...wide.options, allow: 'read' }), /granted more than was asked/);
  assert.equal(wide.keyring.entries.size, 0);
  assert.equal(mock.revoked.at(-1), mock.issued.at(-1));

  const narrow = setup();
  mock.grant = () => 'fake.read';
  const result = await connect(narrow.root, 'fake', { ...narrow.options, allow: 'read,publish' });
  assert.deepEqual([result.levels, result.missing], [['read'], ['publish']]);
});

test('a provider that needs a client secret gets it from the env or a hidden prompt', async () => {
  const provider = { ...fake, clientSecret: 'required' };
  mock.clientSecret = 'my-own-app-secret';
  const { root, options, env } = setup();
  const prompts = [];
  const ask = async (question, how) => { prompts.push(how); return mock.clientSecret; };
  await connect(root, 'fake', { ...options, provider, allow: 'read', ask });
  assert.deepEqual(prompts, [{ hidden: true }]);
  assert.ok(!redact(`x ${mock.clientSecret} y`, env).includes(mock.clientSecret));
});

test('connecting twice asks to disconnect first', async () => {
  const { root, options } = setup();
  await connect(root, 'fake', { ...options, allow: 'read' });
  await assert.rejects(connect(root, 'fake', { ...options, allow: 'read' }), /already connected/);
});

test('the loopback server ignores a callback with the wrong state', async () => {
  const env = { SHORTFORGE_FAKE_URL: mock.url };
  const open = async (url) => {
    const redirect = new URL(new URL(url).searchParams.get('redirect_uri'));
    assert.equal((await fetch(`${redirect}?code=stolen&state=wrong`)).status, 400);
    assert.equal((await fetch(new URL('/other', redirect))).status, 404);
    await browser(url);
  };
  const tokens = await authorize(fake, { clientId: 'demo-client', scopes: ['fake.read'], open, env });
  assert.ok(tokens.refreshToken);
});

test('a refused login and a silent one both end the wait', async () => {
  const env = { SHORTFORGE_FAKE_URL: mock.url };
  const refuse = async (url) => {
    const query = new URL(url).searchParams;
    await fetch(`${query.get('redirect_uri')}?error=access_denied&state=${query.get('state')}`);
  };
  await assert.rejects(authorize(fake, { clientId: 'c', scopes: ['fake.read'], open: refuse, env }), /access_denied/);
  await assert.rejects(authorize(fake, { clientId: 'c', scopes: ['fake.read'], open: async () => {}, env, timeoutMs: 20 }), /timed out/);
});

test('refresh gives a new access token', async () => {
  const { root, env, store, options } = setup();
  await connect(root, 'fake', { ...options, allow: 'read' });
  const tokens = await fake.refresh(fake, await store.load('fake'), env);
  assert.deepEqual(await fake.account(tokens.accessToken, env), { name: 'Demo Channel' });
});

test('disconnect revokes at the provider, then deletes', async () => {
  const { root, keyring, options, store } = setup();
  await connect(root, 'fake', { ...options, allow: 'read' });
  const { refreshToken } = await store.load('fake');
  assert.deepEqual(await disconnect(root, 'fake', options), { revoked: true });
  assert.equal(mock.revoked.at(-1), refreshToken);
  assert.equal(keyring.entries.size, 0);
  assert.deepEqual(await connections({ ...options, providers: [fake] }), [{ network: 'fake' }]);
  noSecrets(log(root));
});

test('a failed revoke keeps the token unless forced; errors carry no token', async () => {
  const { root, keyring, options } = setup();
  await connect(root, 'fake', { ...options, allow: 'read' });
  mock.fail['/revoke'] = 500;
  await assert.rejects(disconnect(root, 'fake', options), (error) => {
    noSecrets(error.message);
    return /did not revoke.*answered 500 \(invalid_grant\).*--force/.test(error.message);
  });
  assert.equal(keyring.entries.size, 1);
  assert.deepEqual(await disconnect(root, 'fake', { ...options, force: true }), { revoked: false });
  assert.equal(keyring.entries.size, 0);
  noSecrets(log(root));
});

test('connections lists account and permissions, and no token', async () => {
  const { root, options } = setup();
  await connect(root, 'fake', { ...options, allow: 'publish' });
  assert.deepEqual(await connections({ ...options, providers: [fake] }), [{ network: 'fake', account: 'Demo Channel', levels: ['publish'] }]);
});

test('without a keychain: an encrypted file outside the project, with a warning', async () => {
  const { root, env, options, store, warnings } = setup({ keyring: noKeyring, env: { SHORTFORGE_ALLOW_PLAIN_FILE: '1' } });
  const result = await connect(root, 'fake', { ...options, allow: 'read' });
  assert.equal(result.where, 'file');
  const file = join(env.SHORTFORGE_HOME, 'connections.enc');
  const { refreshToken } = await store.load('fake');
  assert.ok(!readFileSync(file).includes(refreshToken), 'stored in clear text');
  assert.ok(!readFileSync(file).includes('Demo Channel'), 'stored in clear text');
  assert.match(warnings.join('\n'), /WARNING/);
  noSecrets(warnings.join('\n'));
  await disconnect(root, 'fake', options);
  assert.ok(!existsSync(file));
});

test('the file fallback honours a passphrase and refuses the wrong one', async () => {
  const home = temp();
  const open = (passphrase) => tokenStore({
    env: { SHORTFORGE_HOME: home, SHORTFORGE_PASSPHRASE: passphrase, SHORTFORGE_KEYCHAIN: 'off' }, projectDir: temp(), warn: () => {},
  });
  await open('correct horse').save('fake', { refreshToken: 'r-1234567890', levels: [] });
  assert.ok(!existsSync(join(home, 'connections.key')));
  assert.equal((await open('correct horse').load('fake')).refreshToken, 'r-1234567890');
  await assert.rejects(open('wrong').load('fake'), /cannot decrypt/);
});

test('the file fallback refuses a folder inside the project', async () => {
  const root = temp();
  const store = tokenStore({ env: { SHORTFORGE_HOME: join(root, 'secrets'), SHORTFORGE_KEYCHAIN: 'off' }, projectDir: root, warn: () => {} });
  await assert.rejects(store.save('fake', { refreshToken: 'r-1234567890' }), /inside the project/);
  assert.ok(!existsSync(join(root, 'secrets')));
});

test('a locked keychain is an error, not "not connected", and nothing is forgotten', async () => {
  let locked = false;
  const memory = memoryKeyring();
  const keyring = async () => {
    if (locked) throw new Error('locked');
    return memory.load();
  };
  const { root, options } = setup({ keyring });
  await connect(root, 'fake', { ...options, allow: 'read' });
  locked = true;
  await assert.rejects(connect(root, 'fake', { ...options, allow: 'read' }), /cannot be read/);
  await assert.rejects(disconnect(root, 'fake', options), /cannot be read/);
  await assert.rejects(options.store.remove('fake'), /could not delete/);
  assert.equal(memory.entries.size, 1);
});

test('an older keychain token that cannot be deleted is reported, also with a file entry', async () => {
  let locked = false;
  const memory = memoryKeyring();
  const { store } = setup({ env: { SHORTFORGE_ALLOW_PLAIN_FILE: '1' }, keyring: async () => { if (locked) throw new Error('locked'); return memory.load(); } });
  await store.save('fake', { refreshToken: 'older-token-1234' });
  locked = true;
  await store.save('fake', { refreshToken: 'newer-token-1234' });
  await assert.rejects(store.remove('fake'), /could not delete/);
  assert.equal((await store.load('fake')).refreshToken, 'newer-token-1234');
  locked = false;
  await store.remove('fake');
  assert.equal(memory.entries.size, 0);
});

test('a provider only reaches its own hosts', () => {
  const real = { name: 'demo', hosts: ['api.example.com'] };
  checkUrl(real, 'https://api.example.com/token');
  for (const url of ['http://api.example.com/token', 'https://evil.example.org/token', 'http://127.0.0.1:1/token']) {
    assert.throws(() => checkUrl(real, url), /refusing to contact/);
  }
  assert.throws(() => checkUrl(fake, 'https://api.example.com/token'), /refusing to contact/);
  assert.throws(() => checkUrl(fake, 'http://localhost:1/token'), /refusing to contact/);
});

test('the CLI never prints a token, also when the provider echoes it back', async () => {
  const { root, env, options } = setup({ keyring: noKeyring, env: { SHORTFORGE_ALLOW_PLAIN_FILE: '1', SHORTFORGE_KEYCHAIN: 'off' } });
  await connect(root, 'fake', { ...options, allow: 'publish' });
  const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
  // Not spawnSync: the mock server runs in this process and must keep answering.
  const run = (...args) => new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args, '--dir', root], { env: { ...process.env, ...env } });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('close', (status) => resolve({ status, output }));
  });
  const listed = await run('connections');
  assert.match(listed.output, /fake {2}Demo Channel {2}\[publish\]/);
  mock.fail['/revoke'] = 400;
  const failed = await run('disconnect', 'fake');
  assert.equal(failed.status, 1);
  for (const result of [listed, failed]) noSecrets(result.output);
  mock.fail = {};
  assert.equal((await run('disconnect', 'fake')).status, 0);
});
