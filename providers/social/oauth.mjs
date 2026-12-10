// OAuth 2.0 Authorization Code with PKCE and a loopback redirect (RFC 8252).
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { conceal } from '../redact.mjs';
import { call, checkUrl } from './http.mjs';

const TIMEOUT_MS = 5 * 60_000;

const client = ({ clientId, clientSecret }) => ({ client_id: clientId, ...(clientSecret && { client_secret: clientSecret }) });

function tokens(data) {
  conceal(data.access_token, data.refresh_token);
  if (typeof data.access_token !== 'string') throw new Error('the provider returned no access token');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    // Absent means "what was asked for" (RFC 6749, 5.1).
    scopes: typeof data.scope === 'string' ? data.scope.split(/[\s,]+/).filter(Boolean) : null,
  };
}

/**
 * Opens the provider's login page and waits for the redirect to this computer.
 * open(url) shows it to the human. Returns the tokens.
 */
export async function authorize(provider, { clientId, clientSecret, scopes, open, env = process.env, timeoutMs = TIMEOUT_MS }) {
  const endpoints = provider.endpoints(env);
  const state = randomBytes(16).toString('hex');
  const verifier = randomBytes(32).toString('base64url');
  conceal(verifier);

  let settle;
  const received = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  received.catch(() => {}); // awaited below; open() may still be running when it fails
  let host;
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const reply = (status, text) => response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }).end(text);
    // Anything else on this port is not our login: ignore it and keep waiting.
    if (request.method !== 'GET' || request.headers.host !== host || url.pathname !== '/callback') return reply(404, 'Not found.');
    if (url.searchParams.get('state') !== state) return reply(400, 'This is not the login ShortForge started.');
    const code = url.searchParams.get('code');
    if (!code) {
      const error = url.searchParams.get('error') ?? '';
      reply(200, 'Not connected. You can close this tab.');
      return settle.reject(new Error(`the login was not completed${/^[a-z_]{1,40}$/.test(error) ? ` (${error})` : ''}`));
    }
    conceal(code);
    reply(200, 'Done. You can close this tab and return to the terminal.');
    return settle.resolve(code);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(provider.loopbackPort?.(env) ?? 0, '127.0.0.1', resolve));
  host = `127.0.0.1:${server.address().port}`;
  const redirectUri = `http://${host}/callback`;
  const timer = setTimeout(() => settle.reject(new Error('timed out waiting for the login')), timeoutMs);

  try {
    const url = checkUrl(provider, endpoints.authorize);
    const query = {
      ...provider.authorizeParams,
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: scopes.join(provider.scopeSeparator ?? ' '),
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    };
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    await open(url.href);
    const code = await received;
    return tokens(await call(provider, endpoints.token, {
      method: 'POST',
      form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, ...client({ clientId, clientSecret }) },
    }));
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

export async function refresh(provider, record, env = process.env) {
  return tokens(await call(provider, provider.endpoints(env).token, {
    method: 'POST',
    form: { grant_type: 'refresh_token', refresh_token: record.refreshToken, ...client(record) },
  }));
}

/** RFC 7009. */
export async function revoke(provider, record, env = process.env) {
  await call(provider, provider.endpoints(env).revoke, {
    method: 'POST',
    form: { token: record.refreshToken, ...client(record) },
  });
}
