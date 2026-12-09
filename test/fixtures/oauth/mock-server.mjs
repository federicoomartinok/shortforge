// A local stand-in for a social network: OAuth with PKCE, account and upload.
// Tokens are made at run time, so nothing token-shaped is committed. Importing
// it starts nothing.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

// paths: where the login page lives; handle(context) answers the routes of a
// particular network, after the access token is checked, and returns true.
export async function mockNetwork({ authorizePath = '/authorize', handle } = {}) {
  const token = (kind) => `${kind}-${randomBytes(18).toString('hex')}`;
  const mock = {
    clientSecret: null, // set to require one
    grant: (asked) => asked, // what the "user" grants
    rotate: false,
    fail: {}, // path -> status
    // For /upload: 'lost' keeps the video and drops the answer, 'dropped' keeps
    // nothing, 'hang' keeps the video and never answers.
    upload: null,
    requests: [],
    uploads: [],
    revoked: [],
    issued: [],
    refreshTokens: new Map(), // token -> scopes
    accessTokens: new Set(),
  };
  const codes = new Map();

  const issue = (scopes, refresh) => {
    const access = token('access');
    mock.accessTokens.add(access);
    mock.issued.push(access);
    if (refresh) {
      mock.refreshTokens.set(refresh, scopes);
      mock.issued.push(refresh);
    }
    return { access_token: access, refresh_token: refresh, scope: scopes, token_type: 'Bearer' };
  };

  const server = createServer(async (request, response) => {
    // On a slow machine a reused idle connection closes under the client.
    response.setHeader('connection', 'close');
    const url = new URL(request.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const form = new URLSearchParams(body.toString('utf8'));
    mock.requests.push({ method: request.method, path: url.pathname, query: url.searchParams, form, headers: request.headers, bytes: body.length });
    const json = (status, data) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    // A hostile or careless server: the error echoes the credentials it was sent.
    if (mock.fail[url.pathname]) {
      return json(mock.fail[url.pathname], { error: 'invalid_grant', error_description: `${body} ${request.headers.authorization}` });
    }
    const secretOk = !mock.clientSecret || form.get('client_secret') === mock.clientSecret;
    const bearerOk = mock.accessTokens.has(request.headers.authorization?.replace('Bearer ', ''));

    if (url.pathname === authorizePath) {
      const code = token('code');
      codes.set(code, url.searchParams);
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state'));
      return response.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname === '/token' && form.get('grant_type') === 'authorization_code') {
      const asked = codes.get(form.get('code'));
      codes.delete(form.get('code'));
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (!asked || !secretOk || challenge !== asked.get('code_challenge') || form.get('redirect_uri') !== asked.get('redirect_uri')) {
        return json(400, { error: 'invalid_grant' });
      }
      return json(200, issue(mock.grant(asked.get('scope')), token('refresh')));
    }
    if (url.pathname === '/token') {
      const old = form.get('refresh_token');
      const scopes = mock.refreshTokens.get(old);
      if (scopes === undefined || !secretOk) return json(400, { error: 'invalid_grant' });
      if (mock.rotate) mock.refreshTokens.delete(old);
      return json(200, issue(scopes, mock.rotate ? token('refresh') : undefined));
    }
    if (url.pathname === '/revoke') {
      mock.revoked.push(form.get('token'));
      mock.refreshTokens.delete(form.get('token'));
      return json(200, {});
    }
    if (!bearerOk) return json(401, { error: 'invalid_token' });
    if (handle && await handle({ request, response, url, body, json, mock })) return undefined;
    if (url.pathname === '/account') return json(200, { name: 'Demo Channel' });
    const video = (n) => ({ id: `v${n}`, url: `https://video.example.com/watch?v=v${n}` });
    if (url.pathname === '/upload') {
      if (mock.upload === 'dropped') return request.socket.destroy();
      // No de-duplication on purpose: sending twice would make two videos.
      mock.uploads.push({ id: url.searchParams.get('id'), visibility: url.searchParams.get('visibility'), key: url.searchParams.get('key'), bytes: body.length });
      if (mock.upload === 'lost') return request.socket.destroy();
      if (mock.upload === 'hang') return undefined;
      return json(200, video(mock.uploads.length));
    }
    if (url.pathname === '/find') {
      return json(200, { items: mock.uploads.flatMap((u, i) => (u.key === url.searchParams.get('key') ? [video(i + 1)] : [])) });
    }
    return json(404, { error: 'not_found' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  mock.url = `http://127.0.0.1:${server.address().port}`;
  mock.close = () => {
    server.close();
    server.closeAllConnections();
  };
  return mock;
}
