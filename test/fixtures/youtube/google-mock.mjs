// A local stand-in for Google: OAuth (from the generic mock), the resumable
// upload, channels/playlistItems/videos.list and comments. Shapes follow the
// YouTube Data API v3 docs. Nothing here reaches a real network.
import { mockNetwork } from '../oauth/mock-server.mjs';

export async function mockGoogle() {
  const channel = { id: 'UC-demo-channel', title: 'Demo Channel', uploads: 'UU-demo-channel' };
  const state = {
    channel,
    videos: [], // newest last: { id, snippet, status, bytes }
    sessions: new Map(), // upload_id -> { resource, total, received }
    replies: new Map(), // parentId -> [comment]
    threads: new Map(), // top-level comment id -> { videoId, text }
    // 'break' keeps half of the next bytes and drops the connection; 'hang'
    // completes the video and then never answers on that session; 'expire'
    // forgets the session after the first break; 'deny' completes the video,
    // drops the answer, and then refuses every status query with a 401.
    uploadMode: null,
    replyMode: null, // 'lost': the reply is kept and the answer dropped
  };
  const api = '/youtube/v3';
  const upload = '/upload/youtube/v3/videos';

  const handle = async ({ request, response, url, body, json, mock }) => {
    const q = url.searchParams;
    const finish = (session) => {
      const video = { id: `demo${state.videos.length + 1}`, ...session.resource, bytes: session.received };
      state.videos.push(video);
      session.video = video;
      return video;
    };
    const created = (video) => json(201, { kind: 'youtube#video', id: video.id, snippet: video.snippet, status: { ...video.status, uploadStatus: 'uploaded' } });

    if (url.pathname === upload && request.method === 'POST') {
      if (q.get('uploadType') !== 'resumable' || q.get('part') !== 'snippet,status') return json(400, { error: { errors: [{ reason: 'badRequest' }] } }), true;
      const id = String(state.sessions.size + 1);
      state.sessions.set(id, {
        resource: JSON.parse(body.toString('utf8')),
        total: Number(request.headers['x-upload-content-length']),
        type: request.headers['x-upload-content-type'],
        received: Buffer.alloc(0),
      });
      response.writeHead(200, { location: `${mock.url}${upload}?uploadType=resumable&upload_id=${id}` }).end();
      return true;
    }
    if (url.pathname === upload && request.method === 'PUT') {
      const session = state.sessions.get(q.get('upload_id'));
      if (!session) return json(404, { error: { errors: [{ reason: 'notFound' }] } }), true;
      if (session.video && state.uploadMode === 'hang') return true;
      if (session.video && state.uploadMode === 'deny') return json(401, { error: { errors: [{ reason: 'authError' }] } }), true;
      const range = request.headers['content-range'] ?? '';
      if (range === `bytes */${session.total}`) {
        if (session.video) return created(session.video), true;
        const head = session.received.length ? { range: `bytes=0-${session.received.length - 1}` } : {};
        response.writeHead(308, head).end();
        return true;
      }
      const start = Number(/^bytes (\d+)-/.exec(range)?.[1] ?? 0);
      if (start !== session.received.length) return json(400, { error: { errors: [{ reason: 'badContentRange' }] } }), true;
      if (state.uploadMode === 'break' || state.uploadMode === 'expire') {
        session.received = Buffer.concat([session.received, body.subarray(0, Math.floor(body.length / 2))]);
        if (state.uploadMode === 'expire') state.sessions.delete(q.get('upload_id'));
        state.uploadMode = null;
        request.socket.destroy();
        return true;
      }
      session.received = Buffer.concat([session.received, body]);
      if (session.received.length < session.total) {
        response.writeHead(308, { range: `bytes=0-${session.received.length - 1}` }).end();
        return true;
      }
      const video = finish(session);
      if (state.uploadMode === 'hang') return true;
      if (state.uploadMode === 'deny') return request.socket.destroy(), true;
      return created(video), true;
    }
    if (url.pathname === `${api}/channels`) {
      if (q.get('mine') !== 'true') return json(400, { error: { errors: [{ reason: 'badRequest' }] } }), true;
      return json(200, { items: [{ id: channel.id, snippet: { title: channel.title }, contentDetails: { relatedPlaylists: { uploads: channel.uploads } } }] }), true;
    }
    if (url.pathname === `${api}/playlistItems`) {
      if (q.get('playlistId') !== channel.uploads) return json(404, { error: { errors: [{ reason: 'playlistNotFound' }] } }), true;
      const size = Number(q.get('maxResults') ?? 5);
      const from = Number(q.get('pageToken') ?? 0);
      const newest = [...state.videos].reverse();
      const page = newest.slice(from, from + size);
      return json(200, {
        items: page.map((v) => ({ contentDetails: { videoId: v.id } })),
        ...(from + size < newest.length && { nextPageToken: String(from + size) }),
      }), true;
    }
    if (url.pathname === `${api}/videos`) {
      const ids = (q.get('id') ?? '').split(',');
      return json(200, { items: state.videos.filter((v) => ids.includes(v.id)).map((v) => ({ id: v.id, snippet: v.snippet, ...(q.get('part')?.includes('status') && { status: { uploadStatus: 'uploaded', ...v.status } }) })) }), true;
    }
    if (url.pathname === `${api}/commentThreads`) {
      const thread = state.threads.get(q.get('id'));
      return json(200, { items: thread ? [{ id: q.get('id'), snippet: { videoId: thread.videoId, topLevelComment: { id: q.get('id'), snippet: { textOriginal: thread.text } } } }] : [] }), true;
    }
    if (url.pathname === `${api}/comments` && request.method === 'GET') {
      const list = state.replies.get(q.get('parentId')) ?? [];
      return json(200, { items: list }), true;
    }
    if (url.pathname === `${api}/comments` && request.method === 'POST') {
      const { snippet } = JSON.parse(body.toString('utf8'));
      const list = state.replies.get(snippet.parentId) ?? [];
      const comment = { id: `${snippet.parentId}.r${list.length + 1}`, snippet: { parentId: snippet.parentId, textOriginal: snippet.textOriginal, authorChannelId: { value: channel.id } } };
      state.replies.set(snippet.parentId, [...list, comment]);
      if (state.replyMode === 'lost') return request.socket.destroy(), true;
      return json(200, comment), true;
    }
    return false;
  };

  const mock = await mockNetwork({ authorizePath: '/o/oauth2/v2/auth', handle });
  return Object.assign(mock, { google: state });
}
