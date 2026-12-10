// The Instagram Reels connector, against a local mock of Meta's Graph API only.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { connect } from '../cli/lib/connect.mjs';
import { actionKey } from '../cli/lib/external.mjs';
import { init } from '../cli/lib/init.mjs';
import { runDue } from '../cli/lib/schedule.mjs';
import { seal } from '../cli/lib/seal.mjs';
import facebook from '../providers/social/facebook.mjs';
import instagram, { instagramAt, specProblem } from '../providers/social/instagram.mjs';
import { checkUrl } from '../providers/social/http.mjs';
import { tokenStore } from '../providers/social/store.mjs';
import { IG, mockMeta, mp4, USER } from './fixtures/meta/graph-mock.mjs';

const mock = await mockMeta();
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-instagram-'))) - 1];
after(() => {
  mock.close();
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  Object.assign(mock, {
    grant: (asked) => asked.split(','), fail: {}, usage: null, requests: [], revoked: [],
    igLinked: true, containers: new Map(), media: [], containerStatus: () => 'FINISHED', igUsage: 0, publishMode: null,
  });
});

const SCOPES = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'];
const past = '2026-01-01T10:00:00Z';
const passes = () => ({ errors: [], notes: [] });
const video = mp4({ seconds: 30 });
const sha = createHash('sha256').update(video).digest('hex');
const key = actionKey({ id: 'a', videoSha256: sha, network: 'instagram' });
const ig = (options = {}) => instagramAt({ base: mock.url, settleMs: 0, pollMs: 0, callTimeoutMs: 2000, uploadTimeoutMs: 2000, ...options });
const plan = (post = {}) => JSON.stringify({ id: 'a', posts: [{ platform: 'instagram', title: 'Glass rain on a far planet', description: 'A short about weather elsewhere. #space', visibility: 'public', ...post }] });
const AUTO = 'networks:\n  instagram:\n    publish: auto\n';

async function project({ policy, posts, file = video } = {}) {
  const root = temp();
  init(root);
  const item = join(root, 'work', 'a');
  const fileSha = createHash('sha256').update(file).digest('hex');
  mkdirSync(join(item, 'out'), { recursive: true });
  writeFileSync(join(item, 'out', 'video.mp4'), file);
  writeFileSync(join(item, 'state.json'), JSON.stringify({ id: 'a', step: 'scheduled', owner: null, blocked: null, updatedAt: past }));
  writeFileSync(join(item, 'publish-plan.json'), plan(posts));
  if (policy) writeFileSync(join(root, 'channel', 'policy.yaml'), policy);
  writeFileSync(join(item, 'qa-report.json'), JSON.stringify({
    id: 'a', video: 'out/video.mp4', videoSha256: fileSha, verdict: 'pass', checks: [{ question: 'q', answer: 'yes', evidence: 'e' }],
  }));
  const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_KEYCHAIN: 'off' };
  const store = tokenStore({ env, projectDir: root, warn: () => {} });
  const pageToken = mock.issuePage();
  await store.save('instagram', { refreshToken: pageToken, clientId: mock.appId, clientSecret: mock.appSecret, account: IG.username, levels: ['publish'], userId: USER });
  const read = (name) => readFileSync(join(root, name), 'utf8');
  const planSha = () => createHash('sha256').update(readFileSync(join(item, 'publish-plan.json'))).digest('hex');
  writeFileSync(join(item, 'schedule.json'), JSON.stringify({ id: 'a', entries: [{ network: 'instagram', at: past, status: 'pending' }] }));
  return {
    root, item, env, store, pageToken,
    run: (provider = ig(), extra = {}) => runDue(root, { env: { ...env, ...extra }, store, check: passes, providerFor: () => provider }),
    entry: () => JSON.parse(read('work/a/schedule.json')).entries[0],
    publication: () => JSON.parse(read('work/a/publication.json')).results[0],
    log: () => read('work/a/actions.log').trim().split('\n').map(JSON.parse),
    approve: (change = {}) => writeFileSync(join(item, 'approval.json'), JSON.stringify(seal({
      id: 'a', approvedBy: 'owner', approvedAt: past, video: 'out/video.mp4', videoSha256: fileSha, platforms: ['instagram'], publishPlanSha256: planSha(), ...change,
    }, env))),
    readAll: () => [read('memory/actions.log'), read('work/a/actions.log'), read('work/a/schedule.json')].join('\n'),
  };
}

const containers = () => mock.requests.filter((r) => r.method === 'POST' && r.path === `/v27.0/${IG.id}/media`);
const publishes = () => mock.requests.filter((r) => r.path === `/v27.0/${IG.id}/media_publish`);
const noSecrets = (text) => {
  for (const secret of [...mock.issued, mock.appSecret]) assert.ok(!text.includes(secret), `a credential appears in: ${text}`);
};

test('the scopes are exactly the four Instagram needs; with Facebook, the five Meta ones', () => {
  assert.deepEqual(instagram.scopes, { publish: SCOPES });
  assert.deepEqual([...new Set([...facebook.scopes.publish, ...instagram.scopes.publish])].sort(),
    ['instagram_basic', 'instagram_content_publish', 'pages_manage_posts', 'pages_read_engagement', 'pages_show_list']);
  assert.equal(instagram.publicAtOnce, true);
  for (const url of ['https://graph.facebook.com/v27.0/me', 'https://rupload.facebook.com/ig-api-upload/v27.0/1']) assert.doesNotThrow(() => checkUrl(instagram, url));
  assert.throws(() => checkUrl(instagram, 'https://graph.instagram.com/me'), /refusing/, 'Instagram Login is not the path used');
});

test('connect: Facebook Login with the four scopes, the account is the linked Instagram one', async () => {
  const root = temp();
  const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_KEYCHAIN: 'off', SHORTFORGE_INSTAGRAM_CLIENT_ID: mock.appId, SHORTFORGE_INSTAGRAM_CLIENT_SECRET: mock.appSecret };
  const store = tokenStore({ env, projectDir: root, warn: () => {} });
  const result = await connect(root, 'instagram', {
    allow: 'publish', env, store, provider: ig(), open: async (url) => { await (await fetch(url, { redirect: 'follow' })).text(); },
  });
  assert.equal(result.account, IG.username);
  assert.equal(mock.requests.find((r) => r.path === '/v27.0/dialog/oauth').query.get('scope'), SCOPES.join(','));
  assert.ok(mock.pageTokens.has((await store.load('instagram')).refreshToken));
});

test('an approved public post: one Reel, the AI label on, the key in the caption, the limit asked first', async () => {
  const p = await project();
  p.approve();
  const [r] = await p.run();
  assert.equal(r.status, 'done', r.detail);
  assert.equal(mock.media.length, 1);
  const [media] = mock.media;
  assert.equal(media.caption, `A short about weather elsewhere. #space\n\n${key}`);
  assert.equal(media.is_ai_generated, 'true');
  assert.ok(media.bytes.equals(video));
  const [container] = mock.containers.values();
  assert.equal(container.fields.media_type, 'REELS');
  assert.equal(container.fields.upload_type, 'resumable');
  const upload = mock.requests.find((q) => q.path.startsWith('/ig-api-upload/'));
  assert.equal(upload.headers.authorization, `OAuth ${p.pageToken}`);
  assert.equal(upload.headers.offset, '0');
  assert.equal(upload.headers.file_size, String(video.length));
  const order = mock.requests.map((q) => q.path);
  assert.ok(order.indexOf(`/v27.0/${IG.id}/content_publishing_limit`) < order.indexOf(`/v27.0/${IG.id}/media_publish`), 'the limit is read before publishing');
  assert.equal(p.publication().url, media.permalink);
  assert.equal(p.log().at(-1).who, 'owner');
  noSecrets(p.readAll());
});

test('never under auto, never without approval, never for a plan that is not public', async () => {
  const cases = [
    [{ policy: AUTO }, (p) => p, /never sent under "auto"/],
    [{ policy: AUTO, posts: { visibility: 'private' } }, (p) => p, /never sent under "auto"/],
    [{}, (p) => p, /needs your approval/],
    [{ posts: { visibility: 'private' } }, (p) => p.approve(), /needs your approval of a plan whose instagram post says "visibility": "public"/],
    [{ posts: { visibility: 'draft' } }, (p) => p.approve(), /"visibility": "public"/],
  ];
  for (const [options, arrange, reason] of cases) {
    const p = await project(options);
    arrange(p);
    const [r] = await p.run();
    assert.equal(r.status, 'waiting', String(reason));
    assert.match(r.detail, reason);
  }
  assert.equal(containers().length, 0);
  assert.equal(mock.media.length, 0);
  const before = mock.requests.length;
  await assert.rejects(ig().publish({ accessToken: 'x', video, key, visibility: 'private', approved: true, post: JSON.parse(plan()).posts[0], env: {} }), (e) => e.notSent);
  await assert.rejects(ig().publish({ accessToken: 'x', video, key, visibility: 'public', approved: false, post: JSON.parse(plan()).posts[0], env: {} }), (e) => e.notSent);
  assert.equal(mock.requests.length, before, 'the provider refuses on its own too');
});

test('check rejects "publish: auto" for Instagram and an Instagram post that is not public', async () => {
  const errors = async (options) => {
    const p = await project(options);
    return checkWork(p.root, { env: p.env }).errors.join('\n');
  };
  assert.match(await errors({ policy: AUTO }), /instagram publishes in public at once, so "publish: auto" is not allowed/);
  assert.match(await errors({ posts: { visibility: 'private' } }), /instagram: Instagram has no private or draft upload/);
  const fine = await errors({ policy: 'networks:\n  instagram:\n    publish: approve\n' });
  assert.doesNotMatch(fine, /instagram/i);
});

test('approve warns in capitals that Instagram is public at once, and still needs the typed code', async () => {
  const p = await project();
  let question;
  await assert.rejects(approve(p.root, 'a', { platforms: ['instagram'], by: 'owner', env: p.env, ask: async (q) => { question = q; return 'y'; } }), /code did not match/);
  assert.match(question, /INSTAGRAM WILL BE PUBLIC AT ONCE/);
  assert.match(question, /To approve, type [0-9a-f]{8}: $/);
});

test('the AI label is on by default; an approved plan may turn it off', async () => {
  const p = await project({ posts: { aiGenerated: false } });
  p.approve();
  await p.run();
  assert.equal(mock.media[0].is_ai_generated, 'false');
});

test('a container in ERROR or EXPIRED, or never ready: nothing published, a clear failure', async () => {
  for (const [status, reason] of [[() => 'ERROR', /container is ERROR/], [() => 'EXPIRED', /container is EXPIRED/], [() => 'IN_PROGRESS', /not ready after 5 checks/]]) {
    mock.containerStatus = status;
    const p = await project();
    p.approve();
    const [r] = await p.run();
    assert.equal(r.status, 'failed', String(reason));
    assert.match(r.detail, reason);
    assert.equal(p.log().at(-1).refused, true, 'nothing reached the public');
  }
  assert.equal(publishes().length, 0);
  assert.equal(mock.media.length, 0);
  const polls = mock.requests.filter((r) => r.query.get('fields') === 'status_code').length;
  assert.equal(polls, 1 + 1 + 5, 'at most five checks');
});

test('a timeout on media_publish: unknown, then the lookup finds it, so exactly one post', async () => {
  const p = await project();
  p.approve();
  mock.publishMode = 'hang';
  const [first] = await p.run(ig({ callTimeoutMs: 300 }));
  assert.equal(first.status, 'unknown');
  assert.equal(mock.media.length, 1, 'it was published');
  mock.publishMode = null;
  const [second] = await p.run();
  assert.equal(second.status, 'done');
  assert.match(second.detail, /found on the network/);
  assert.equal(mock.media.length, 1, 'not published twice');
  assert.equal(containers().length, 1);
  assert.equal(p.publication().remoteId, mock.media[0].id);
});

test('a lost answer with nothing published: the lookup proves absence, and one retry is sent', async () => {
  const p = await project();
  p.approve();
  mock.publishMode = 'down';
  const patient = ig({ settleMs: 60 * 60_000 });
  assert.equal((await p.run(patient))[0].status, 'unknown');
  mock.publishMode = null;
  const [early] = await p.run(patient);
  assert.match(early.detail, /too soon/);
  assert.equal(containers().length, 1);
  const [second] = await p.run();
  assert.equal(second.status, 'done');
  assert.equal(mock.media.length, 1);
  assert.equal(containers().length, 2);
});

test('two posts with the key need a person; a near miss is no match', async () => {
  const p = await project();
  p.approve();
  mock.media.push({ id: '61', caption: `one ${key}` }, { id: '62', caption: `two\n\n${key}` });
  const [r] = await p.run();
  assert.equal(r.status, 'waiting');
  assert.match(r.detail, /2 Instagram posts carry this upload's key \(62, 61\)/);
  mock.media = [{ id: '63', caption: `${key}x` }];
  const q = await project();
  q.approve();
  assert.equal((await q.run())[0].status, 'done');
  assert.equal(containers().length, 1);
});

test('caps: Instagram\'s own limit, and 50 in 24 hours locally (verificar)', async () => {
  const p = await project();
  p.approve();
  mock.igUsage = 50;
  const [r] = await p.run();
  assert.equal(r.status, 'failed');
  assert.match(r.detail, /own limit is reached: 50 of 50/);
  assert.equal(publishes().length, 0);

  const q = await project();
  q.approve();
  const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  writeFileSync(join(q.env.SHORTFORGE_HOME, 'quota-instagram.json'), JSON.stringify({ posts: Array(50).fill(hourAgo) }));
  const [full] = await q.run();
  assert.equal(full.status, 'waiting');
  assert.match(full.detail, /instagram post cap reached: a post would be post 51 in 24 hours, and the cap is 50/);
  assert.match((await q.run(ig(), { SHORTFORGE_INSTAGRAM_POST_CAP: '101' }))[0].detail, /above Meta's limit of 100/);
  assert.equal(containers().length, 1, 'only the first project made a container');
});

test('the spec is checked locally: 3 s to 15 min, 300 MB, MP4 or MOV', async () => {
  assert.equal(specProblem(video), null);
  assert.equal(specProblem(mp4({ seconds: 900, width: 1080, height: 1080 })), null, 'any frame, up to 15 minutes');
  assert.match(specProblem(mp4({ seconds: 2 })), /3 seconds to 15 minutes; this video lasts 2\.0/);
  assert.match(specProblem(mp4({ seconds: 901 })), /this video lasts 901\.0/);
  assert.match(specProblem({ length: 301 * 1024 * 1024 }), /at most 300 MB/);
  assert.match(specProblem(Buffer.from('plain text')), /not an MP4 or MOV/);
  const p = await project({ file: mp4({ seconds: 2 }) });
  p.approve();
  const [r] = await p.run();
  assert.equal(r.status, 'waiting');
  assert.match(r.detail, /3 seconds to 15 minutes/);
  assert.equal(containers().length, 0);
});

test('a caption Instagram would refuse waits, and nothing is sent', async () => {
  for (const [description, reason] of [['x'.repeat(2200), /at most 2200 characters/], [Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' '), /at most 30 hashtags/]]) {
    const p = await project({ posts: { description } });
    p.approve();
    const [r] = await p.run();
    assert.equal(r.status, 'waiting');
    assert.match(r.detail, reason);
  }
  assert.equal(containers().length, 0);
});

test('secrets never reach a log or a result; a Page with no Instagram account says so', async () => {
  const p = await project();
  p.approve();
  mock.fail[`/v27.0/${IG.id}/media`] = 'POST 400';
  const [r] = await p.run();
  assert.equal(r.status, 'failed');
  noSecrets(JSON.stringify(r));
  noSecrets(p.readAll());

  const q = await project();
  q.approve();
  mock.fail = {};
  mock.igLinked = false;
  const [s] = await q.run();
  assert.match(s.detail, /no Instagram professional account linked/);
});
