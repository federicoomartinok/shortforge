// A local stand-in for Meta: Facebook Login with PKCE, the long-lived token
// exchange, Pages, permissions, and Page Reels (start, rupload, status, finish,
// list). Shapes follow the Graph API docs (v27.0). Tokens are made at run time,
// so nothing token-shaped is committed. Nothing here reaches a real network.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

export const PAGE = { id: '1000000000000001', name: 'Demo Page' };
export const USER = '2000000000000002';

export async function mockMeta() {
  const token = (kind) => `${kind}${randomBytes(18).toString('hex')}`;
  const mock = {
    appId: 'demo-app',
    appSecret: 'demo-app-secret-not-real',
    // What the "user" grants, from what was asked (a comma-separated list).
    grant: (asked) => asked.split(','),
    pages: () => [{ ...PAGE, tasks: ['CREATE_CONTENT', 'MANAGE'] }],
    fail: {}, // path -> status, or "METHOD status" (the answer echoes the credentials it was sent)
    usage: null, // the X-Business-Use-Case-Usage header to send
    requests: [],
    issued: [],
    users: new Map(), // user token -> granted permissions
    pageTokens: new Set(),
    reels: [], // { id, description, video_state, is_ai_generated, status, bytes }
    uploads: new Map(), // video_id -> { bytes, offset, size }
    // 'hang' keeps the reel and never answers the finish; 'lost' keeps it and
    // drops the answer; 'down' answers 503 and keeps nothing.
    finishMode: null,
    revoked: [],
  };
  const codes = new Map();
  const v = '/v27.0';

  const issueUser = (permissions) => {
    const t = token('EAAuser');
    mock.users.set(t, permissions);
    mock.issued.push(t);
    return t;
  };
  mock.issuePage = () => {
    const t = token('EAApage');
    mock.pageTokens.add(t);
    mock.issued.push(t);
    return t;
  };

  const server = createServer(async (request, response) => {
    response.setHeader('connection', 'close');
    const url = new URL(request.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const form = new URLSearchParams(request.headers['content-type']?.startsWith('application/x-www-form-urlencoded') ? body.toString('utf8') : '');
    mock.requests.push({ method: request.method, path: url.pathname, query: url.searchParams, form, headers: request.headers, bytes: body });
    if (mock.usage) response.setHeader('x-business-use-case-usage', JSON.stringify(mock.usage));
    const json = (status, data) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    const error = (status, code, type = 'OAuthException') => json(status, { error: { message: 'refused', type, code } });
    const [failMethod, failStatus] = String(mock.fail[url.pathname] ?? '').includes(' ') ? mock.fail[url.pathname].split(' ') : [request.method, mock.fail[url.pathname]];
    if (failStatus && failMethod === request.method) {
      return json(Number(failStatus), { error: { message: `${body} ${request.headers.authorization}`, type: 'OAuthException', code: 1 } });
    }

    if (url.pathname === `${v}/dialog/oauth`) {
      const code = token('code');
      codes.set(code, url.searchParams);
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state'));
      return response.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname === `${v}/oauth/access_token` && request.method === 'POST') {
      if (form.get('client_id') !== mock.appId || form.get('client_secret') !== mock.appSecret) return error(400, 101);
      if (form.get('grant_type') === 'authorization_code') {
        const asked = codes.get(form.get('code'));
        codes.delete(form.get('code'));
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!asked || challenge !== asked.get('code_challenge') || form.get('redirect_uri') !== asked.get('redirect_uri')) return error(400, 100);
        return json(200, { access_token: issueUser(mock.grant(asked.get('scope'))), token_type: 'bearer', expires_in: 3600 });
      }
      if (form.get('grant_type') === 'fb_exchange_token') {
        const granted = mock.users.get(form.get('fb_exchange_token'));
        if (!granted) return error(400, 190);
        return json(200, { access_token: issueUser(granted), token_type: 'bearer', expires_in: 5183944 });
      }
      return error(400, 100);
    }

    const auth = /^OAuth (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    const user = mock.users.get(auth);
    const page = mock.pageTokens.has(auth);
    const app = auth === `${mock.appId}|${mock.appSecret}`;

    // rupload: the bytes of a started upload, with the Page token.
    const rupload = /^\/video-upload\/v27\.0\/(\d+)$/.exec(url.pathname);
    if (rupload) {
      if (!page) return error(401, 190);
      const upload = mock.uploads.get(rupload[1]);
      if (!upload || request.headers.offset !== '0' || Number(request.headers.file_size) !== body.length) return error(400, 100);
      upload.bytes = body;
      return json(200, { success: true });
    }
    if (!user && !page && !app) return error(400, 190);

    if (url.pathname === `${v}/me` && request.method === 'GET') {
      return json(200, page ? { id: PAGE.id, name: PAGE.name } : { id: USER, name: 'Demo User' });
    }
    if (url.pathname === `${v}/me/permissions` && user && request.method === 'GET') {
      return json(200, { data: ['public_profile', ...user].map((permission) => ({ permission, status: 'granted' })) });
    }
    if ((url.pathname === `${v}/me/permissions` && user) || (url.pathname === `${v}/${USER}/permissions` && app)) {
      if (request.method !== 'DELETE') return error(400, 100);
      mock.revoked.push(url.pathname);
      mock.users.clear();
      mock.pageTokens.clear();
      return json(200, { success: true });
    }
    if (url.pathname === `${v}/me/accounts` && user) {
      const pages = mock.pages().map((p) => ({ ...p, access_token: mock.issuePage() }));
      return json(200, { data: pages });
    }
    if (url.pathname === `${v}/${PAGE.id}/video_reels` && page && request.method === 'POST') {
      if (form.get('upload_phase') === 'start') {
        const id = String(3000000000000000 + mock.uploads.size + 1);
        mock.uploads.set(id, { bytes: null });
        const host = request.headers.host;
        return json(200, { video_id: id, upload_url: `http://${host}/video-upload/v27.0/${id}` });
      }
      if (form.get('upload_phase') === 'finish') {
        const id = form.get('video_id');
        if (!mock.uploads.get(id)?.bytes) return error(400, 100);
        if (mock.finishMode === 'down') return json(503, { error: { type: 'OAuthException', code: 2 } });
        mock.reels.push({
          id, description: form.get('description'), video_state: form.get('video_state'),
          is_ai_generated: form.get('is_ai_generated'), status: { video_status: 'ready' }, bytes: mock.uploads.get(id).bytes,
        });
        if (mock.finishMode === 'hang') return undefined;
        if (mock.finishMode === 'lost') return request.socket.destroy();
        return json(200, { success: true });
      }
      return error(400, 100);
    }
    if (url.pathname === `${v}/${PAGE.id}/video_reels` && page) {
      const size = Number(url.searchParams.get('limit') ?? 25);
      const from = Number(url.searchParams.get('after') ?? 0);
      const newest = [...mock.reels].reverse();
      const more = from + size < newest.length;
      return json(200, {
        data: newest.slice(from, from + size).map((r) => ({ id: r.id, description: r.description, status: r.status })),
        paging: { cursors: { after: String(from + size) }, ...(more && { next: 'next-page' }) },
      });
    }
    const video = /^\/v27\.0\/(\d+)$/.exec(url.pathname);
    if (video && page && mock.uploads.has(video[1])) {
      return json(200, { id: video[1], status: { uploading_phase: { status: mock.uploads.get(video[1]).bytes ? 'complete' : 'not_started' } } });
    }
    return error(404, 803);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  mock.url = `http://127.0.0.1:${server.address().port}`;
  mock.close = () => {
    server.close();
    server.closeAllConnections();
  };
  return mock;
}

/**
 * The boxes of an MP4 that probeMp4 reads (ftyp, moov: mvhd, one video and one
 * audio track). No media data: it only has to describe a file.
 */
export function mp4({ seconds = 20, width = 1080, height = 1920, video = 'avc1', audio = 'mp4a' } = {}) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const box = (type, ...parts) => {
    const content = Buffer.concat(parts);
    return Buffer.concat([u32(content.length + 8), Buffer.from(type, 'latin1'), content]);
  };
  const track = (handler, codec, w = 0, h = 0) => box('trak',
    box('tkhd', Buffer.alloc(76), u32(w * 65536), u32(h * 65536)),
    box('mdia',
      box('hdlr', Buffer.alloc(8), Buffer.from(handler, 'latin1'), Buffer.alloc(13)),
      box('minf', box('stbl', box('stsd', Buffer.alloc(4), u32(1), box(codec, Buffer.alloc(8)))))));
  return Buffer.concat([
    box('ftyp', Buffer.from('isom', 'latin1'), u32(512)),
    box('moov',
      box('mvhd', Buffer.alloc(12), u32(1000), u32(Math.round(seconds * 1000)), Buffer.alloc(80)),
      ...(video ? [track('vide', video, width, height)] : []),
      ...(audio ? [track('soun', audio)] : [])),
    box('mdat', randomBytes(64)),
  ]);
}
