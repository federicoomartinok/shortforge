import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credentialIn } from '../cli/lib/check.mjs';
import { tokenStore } from '../providers/social/store.mjs';

test('example markers only count at the edges of a lowercase value', () => {
  const check = (value) => credentialIn('client_secret: ' + value);
  assert.ok(check('abcdefghmy' + 'secret' + 'value12345'));
  assert.ok(!check('exampleabcdefghmyvalue12345'));
  assert.ok(!check('abcdefghmyvalue12345secret'));
});

test('file storage needs consent even with the keychain disabled', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sf-storage-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const warnings = [];
  const open = (env = {}) => tokenStore({
    env: { SHORTFORGE_HOME: home, ...env },
    keyring: async () => { throw new Error('unavailable'); },
    warn: (message) => warnings.push(message),
  });
  const record = { account: 'Demo' };
  const instructions = /SHORTFORGE_PASSPHRASE.*SHORTFORGE_ALLOW_PLAIN_FILE=1/;
  for (const env of [{}, { SHORTFORGE_KEYCHAIN: 'off' }, { SHORTFORGE_ALLOW_PLAIN_FILE: '0' }]) {
    await assert.rejects(open(env).save('fake', record), instructions);
    assert.deepEqual(readdirSync(home), []);
  }
  const optedIn = open({ SHORTFORGE_ALLOW_PLAIN_FILE: '1' });
  assert.equal(await optedIn.save('fake', record), 'file');
  const snapshot = () => readFileSync(join(home, 'connections.enc'));
  const before = snapshot();
  warnings.length = 0;
  assert.deepEqual(await open().load('fake'), record);
  assert.match(warnings.pop(), /WARNING/);
  await assert.rejects(open().save('fake', { account: 'Other' }), instructions);
  assert.deepEqual(snapshot(), before);
  await open().remove('fake');
  assert.match(warnings.pop(), /WARNING/);
  assert.equal(await open().load('fake'), null);
});
