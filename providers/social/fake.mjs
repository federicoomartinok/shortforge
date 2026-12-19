// A network that does not exist, for tests and for trying the flow. It talks
// only to a mock server on this computer, named by SHORTFORGE_FAKE_URL.
import { call } from './http.mjs';
import { refresh, revoke } from './oauth.mjs';

function base(env) {
  if (!env.SHORTFORGE_FAKE_URL) throw new Error('the fake network needs SHORTFORGE_FAKE_URL (a mock server on 127.0.0.1)');
  return env.SHORTFORGE_FAKE_URL.replace(/\/+$/, '');
}

export default {
  name: 'fake',
  loopbackOnly: true,
  hosts: [],
  clientSecret: 'none', // or 'required', when a network demands one from desktop apps
  scopes: { read: ['fake.read'], publish: ['fake.upload'], reply: ['fake.comment'] },
  endpoints: (env) => ({
    authorize: `${base(env)}/authorize`,
    token: `${base(env)}/token`,
    revoke: `${base(env)}/revoke`,
    account: `${base(env)}/account`,
    upload: `${base(env)}/upload`,
    find: `${base(env)}/find`,
  }),
  refresh,
  revoke,
  settleMs: 0, // the mock lists an upload at once
  uploadTimeoutMs: 15 * 60_000, // an upload takes longer than the other calls
  async account(accessToken, env) {
    const data = await call(this, this.endpoints(env).account, { token: accessToken });
    return { name: String(data.name ?? 'unknown') };
  },
  async publish({ accessToken, video, id, key, visibility, env }) {
    const url = new URL(this.endpoints(env).upload);
    url.searchParams.set('id', id);
    url.searchParams.set('visibility', visibility);
    url.searchParams.set('key', key); // kept as metadata, so find() can search it
    const data = await call(this, url, {
      method: 'POST', token: accessToken, body: video, headers: { 'content-type': 'video/mp4' }, timeoutMs: this.uploadTimeoutMs,
    });
    return { remoteId: data.id && String(data.id), url: String(data.url) };
  },
  async find(key, { accessToken, env }) {
    const url = new URL(this.endpoints(env).find);
    url.searchParams.set('key', key);
    const { items } = await call(this, url, { token: accessToken });
    // Only an explicit empty list says it is not there.
    if (!Array.isArray(items)) return {};
    if (!items.length) return { found: false };
    return { found: true, remoteId: String(items[0].id), url: String(items[0].url) };
  },
};
