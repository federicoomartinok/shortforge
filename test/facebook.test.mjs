// The Facebook Reels connector, against a local mock of Meta's Graph API only.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approve } from '../cli/lib/approve.mjs';
import { connect, disconnect } from '../cli/lib/connect.mjs';
import { credentialIn } from '../cli/lib/check.mjs';
import { actionKey } from '../cli/lib/external.mjs';
import { init } from '../cli/lib/init.mjs';
import { runDue } from '../cli/lib/schedule.mjs';
import { seal } from '../cli/lib/seal.mjs';
import facebook, { facebookAt, specProblem } from '../providers/social/facebook.mjs';
import { checkUrl } from '../providers/social/http.mjs';
import { backoffFrom } from '../providers/social/meta.mjs';
import { probeMp4 } from '../providers/social/mp4.mjs';
import { tokenStore } from '../providers/social/store.mjs';
import { mockMeta, mp4, PAGE, USER } from './fixtures/meta/graph-mock.mjs';

const mock = await mockMeta();
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-facebook-'))) - 1];
after(() => {
  mock.close();
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  Object.assign(mock, { grant: (asked) => asked.split(','), fail: {}, usage: null, requests: [], reels: [], uploads: new Map(), finishMode: null, revoked: [] });
});

const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
const past = '2026-01-01T10:00:00Z';
const passes = () => ({ errors: [], notes: [] });
const video = mp4();
const sha = createHash('sha256').update(video).digest('hex');
const key = actionKey({ id: 'a', videoSha256: sha, network: 'facebook' });
const fb = (options = {}) => facebookAt({ base: mock.url, settleMs: 0, callTimeoutMs: 2000, uploadTimeoutMs: 2000, ...options });
const plan = (post = {}) => JSON.stringify({ id: 'a', posts: [{ platform: 'facebook', title: 'Glass rain on a far planet', description: 'A short about weather elsewhere.', visibility: 'private', ...post }] });

async function project({ policy, qa = true, posts, file = video } = {}) {
  const root = temp();
  init(root);
  const item = join(root, 'work', 'a');
  const fileSha = createHash('sha256').update(file).digest('hex');
  mkdirSync(join(item, 'out'), { recursive: true });
  writeFileSync(join(item, 'out', 'video.mp4'), file);
  writeFileSync(join(item, 'state.json'), JSON.stringify({ id: 'a', step: 'scheduled', owner: null, blocked: null, updatedAt: past }));
  writeFileSync(join(item, 'publish-plan.json'), plan(posts));
  if (policy) writeFileSync(join(root, 'channel', 'policy.yaml'), policy);
  if (qa) {
    writeFileSync(join(item, 'qa-report.json'), JSON.stringify({
      id: 'a', video: 'out/video.mp4', videoSha256: fileSha, verdict: 'pass', checks: [{ question: 'q', answer: 'yes', evidence: 'e' }],
    }));
  }
  const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_KEYCHAIN: 'off' };
  const store = tokenStore({ env, projectDir: root, warn: () => {} });
  const pageToken = mock.issuePage();
  await store.save('facebook', { refreshToken: pageToken, clientId: mock.appId, clientSecret: mock.appSecret, account: PAGE.name, levels: ['publish'], userId: USER });
  const read = (name) => readFileSync(join(root, name), 'utf8');
  const planSha = () => createHash('sha256').update(readFileSync(join(item, 'publish-plan.json'))).digest('hex');
  const scheduleNow = () => writeFileSync(join(item, 'schedule.json'), JSON.stringify({ id: 'a', entries: [{ network: 'facebook', at: past, status: 'pending' }] }));
  scheduleNow();
  return {
    root, item, env, store, pageToken, scheduleNow,
    run: (provider = fb(), extra = {}) => runDue(root, { env: { ...env, ...extra }, store, check: passes, providerFor: () => provider }),
    entry: () => JSON.parse(read('work/a/schedule.json')).entries[0],
    publication: () => JSON.parse(read('work/a/publication.json')).results[0],
    log: () => read('work/a/actions.log').trim().split('\n').map(JSON.parse),
    approve: (change = {}) => writeFileSync(join(item, 'approval.json'), JSON.stringify(seal({
      id: 'a', approvedBy: 'owner', approvedAt: past, video: 'out/video.mp4', videoSha256: fileSha, platforms: ['facebook'], publishPlanSha256: planSha(), ...change,
    }, env))),
    readAll: () => [read('memory/actions.log'), read('work/a/actions.log'), read('work/a/schedule.json')].join('\n'),
  };
}

const starts = () => mock.requests.filter((r) => r.path.endsWith('/video_reels') && r.form.get('upload_phase') === 'start');
const finishes = () => mock.requests.filter((r) => r.path.endsWith('/video_reels') && r.form.get('upload_phase') === 'finish');
const noSecrets = (text) => {
  for (const secret of [...mock.issued, mock.appSecret]) assert.ok(!text.includes(secret), `a credential appears in: ${text}`);
};

test('the scopes are exactly the three Facebook needs, and nothing else', () => {
  assert.deepEqual(facebook.scopes, { publish: SCOPES });
  assert.equal(facebook.scopeSeparator, ',');
  assert.equal(facebook.clientSecret, 'required');
  assert.ok(!('clientId' in facebook), 'ships no app');
});

test('the real provider only reaches Meta over HTTPS', () => {
  for (const url of ['https://www.facebook.com/v27.0/dialog/oauth', 'https://graph.facebook.com/v27.0/me', 'https://rupload.facebook.com/video-upload/v27.0/1']) {
    assert.doesNotThrow(() => checkUrl(facebook, url));
  }
  for (const url of ['http://graph.facebook.com/v27.0/me', 'https://graph.facebook.com.evil.example/x', 'http://127.0.0.1:9/x']) {
    assert.throws(() => checkUrl(facebook, url), /refusing/);
  }
  assert.throws(() => checkUrl(fb(), 'https://graph.facebook.com/v27.0/me'), /refusing/);
});

test('connect: PKCE, loopback, the three scopes, a long-lived token, and the Page token kept', async () => {
  const root = temp();
  const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_FACEBOOK_CLIENT_ID: mock.appId, SHORTFORGE_FACEBOOK_CLIENT_SECRET: mock.appSecret };
  const store = tokenStore({ env, projectDir: root, keyring: async () => { throw new Error('no keychain in tests'); }, warn: () => {} });
  const result = await connect(root, 'facebook', {
    allow: 'publish', env, store, provider: fb(), ask: async (q) => assert.fail(`asked: ${q}`),
    open: async (url) => { await (await fetch(url, { redirect: 'follow' })).text(); },
  });
  assert.deepEqual(result.levels, ['publish']);
  assert.equal(result.account, PAGE.name);
  const asked = mock.requests.find((r) => r.path === '/v27.0/dialog/oauth').query;
  assert.equal(asked.get('scope'), SCOPES.join(','));
  assert.equal(asked.get('code_challenge_method'), 'S256');
  assert.match(asked.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  const exchanged = mock.requests.find((r) => r.form.get('grant_type') === 'fb_exchange_token');
  assert.ok(exchanged, 'the short-lived token was exchanged for a long-lived one');
  for (const r of mock.requests) assert.ok(!r.query.toString().includes(mock.appSecret), `the app secret is never in a URL: ${r.path}`);
  const stored = await store.load('facebook');
  assert.deepEqual(Object.keys(stored).sort(), ['account', 'clientId', 'clientSecret', 'connectedAt', 'levels', 'refreshToken', 'userId']);
  assert.ok(mock.pageTokens.has(stored.refreshToken), 'the Page token is what is kept');
  assert.equal(stored.userId, USER);
  noSecrets(readFileSync(join(root, 'memory', 'actions.log'), 'utf8'));
});

test('connect refuses a grant wider than asked, or no Page to post on, and revokes the login', async () => {
  const attempt = async () => {
    const root = temp();
    const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_KEYCHAIN: 'off', SHORTFORGE_FACEBOOK_CLIENT_ID: mock.appId, SHORTFORGE_FACEBOOK_CLIENT_SECRET: mock.appSecret };
    const store = tokenStore({ env, projectDir: root, warn: () => {} });
    await assert.rejects(connect(root, 'facebook', {
      allow: 'publish', env, store, provider: fb(), open: async (url) => { await (await fetch(url, { redirect: 'follow' })).text(); },
    }), (error) => { noSecrets(error.message); return true; });
    assert.equal(await store.load('facebook'), null);
  };
  mock.grant = (asked) => [...asked.split(','), 'pages_manage_ads'];
  await attempt();
  assert.ok(mock.revoked.length, 'the token that was not kept was revoked');
  mock.grant = (asked) => asked.split(',');
  mock.revoked = [];
  const pages = mock.pages;
  mock.pages = () => [{ ...PAGE, tasks: ['ANALYZE'] }];
  try {
    await attempt();
    assert.deepEqual(mock.revoked, ['/v27.0/me/permissions']);
  } finally {
    mock.pages = pages;
  }
});

test('an approved upload: a DRAFT, the AI label on, the key in the description, the bytes by rupload', async () => {
  const p = await project();
  p.approve();
  const [r] = await p.run();
  assert.equal(r.status, 'done', r.detail);
  assert.equal(mock.reels.length, 1);
  const [reel] = mock.reels;
  assert.equal(reel.video_state, 'DRAFT', 'never PUBLISHED');
  assert.equal(reel.is_ai_generated, 'true');
  assert.equal(reel.description, `A short about weather elsewhere.\n\n${key}`);
  assert.ok(reel.bytes.equals(video));
  const upload = mock.requests.find((q) => q.path.startsWith('/video-upload/'));
  assert.equal(upload.headers.authorization, `OAuth ${p.pageToken}`);
  assert.equal(upload.headers.offset, '0');
  assert.equal(upload.headers.file_size, String(video.length));
  assert.equal(p.publication().status, 'uploaded');
  assert.equal(p.publication().url, `https://www.facebook.com/reel/${reel.id}`);
  assert.equal(p.log().at(-1).who, 'owner');
  noSecrets(p.readAll());
});

test('the AI label is on by default; only an approved plan turns it off, never auto', async () => {
  const off = await project({ posts: { aiGenerated: false } });
  off.approve();
  await off.run();
  assert.equal(mock.reels[0].is_ai_generated, 'false', 'the person approved a plan that turns it off');

  mock.reels = [];
  const auto = await project({ policy: 'networks:\n  facebook:\n    publish: auto\n', posts: { aiGenerated: false } });
  const [r] = await auto.run();
  assert.equal(r.status, 'done', r.detail);
  assert.equal(mock.reels[0].is_ai_generated, 'true', 'under auto nobody approved the opt-out');
  assert.equal(mock.reels[0].video_state, 'DRAFT');
});

test('approve says out loud when the plan turns the AI label off', async () => {
  const asked = async (posts) => {
    const p = await project({ posts });
    let question;
    await assert.rejects(approve(p.root, 'a', { platforms: ['facebook'], by: 'owner', env: p.env, ask: async (q) => { question = q; return 'no'; } }), /code did not match/);
    return question;
  };
  assert.match(await asked({ aiGenerated: false }), /FACEBOOK WITHOUT THE AI-GENERATED LABEL/);
  assert.doesNotMatch(await asked({}), /AI-GENERATED/);
});

test('only drafts leave: any other visibility is refused before a call', async () => {
  const before = mock.requests.length;
  await assert.rejects(fb().publish({ accessToken: 'x', video, key, visibility: 'public', post: { title: 't' }, env: {} }), (e) => e.notSent && /only sent as drafts/.test(e.message));
  assert.equal(mock.requests.length, before);
});

test('a timeout on the finish call: unknown, then the lookup finds it, so exactly one reel', async () => {
  const p = await project();
  p.approve();
  mock.finishMode = 'hang';
  const [first] = await p.run(fb({ callTimeoutMs: 300 }));
  assert.equal(first.status, 'unknown');
  assert.equal(p.entry().status, 'unknown');
  assert.equal(mock.reels.length, 1, 'the draft did arrive');

  mock.finishMode = null;
  const [second] = await p.run();
  assert.equal(second.status, 'done');
  assert.match(second.detail, /found on the network/);
  assert.equal(mock.reels.length, 1, 'not sent again');
  assert.equal(starts().length, 1);
  assert.equal(p.publication().remoteId, mock.reels[0].id);
});

test('a lost answer with nothing created: the lookup proves absence, and one retry is sent', async () => {
  const p = await project();
  p.approve();
  mock.finishMode = 'down';
  const patient = fb({ settleMs: 60 * 60_000 });
  const [first] = await p.run(patient);
  assert.equal(first.status, 'unknown', 'a 503 is not a clear refusal');
  assert.equal(mock.reels.length, 0);
  mock.finishMode = null;
  const [early] = await p.run(patient);
  assert.equal(early.status, 'unknown');
  assert.match(early.detail, /too soon/);
  assert.equal(starts().length, 1, 'no retry inside the settle time');
  const [second] = await p.run();
  assert.equal(second.status, 'done');
  assert.equal(mock.reels.length, 1);
  assert.equal(starts().length, 2);
});

test('the lookup matches the exact key: two matches need a person, a near miss is no match', async () => {
  const p = await project();
  p.approve();
  mock.reels.push({ id: '41', description: `one\n\n${key}`, status: { video_status: 'ready' } });
  mock.reels.push({ id: '42', description: `two ${key}`, status: { video_status: 'ready' } });
  const [r] = await p.run();
  assert.equal(r.status, 'waiting');
  assert.match(r.detail, /2 reels on the Facebook Page carry this upload's key \(42, 41\)/);
  assert.equal(starts().length, 0);

  mock.reels = [{ id: '43', description: `${key}0 ${key.toUpperCase()}`, status: { video_status: 'ready' } }];
  const q = await project();
  q.approve();
  assert.equal((await q.run())[0].status, 'done', 'zero exact matches: absent, so uploaded');
  assert.equal(starts().length, 1);
});

test('a match Facebook could not process counts as failed, and is uploaded again at once', async () => {
  const p = await project();
  p.approve();
  mock.finishMode = 'hang';
  assert.equal((await p.run(fb({ callTimeoutMs: 300, settleMs: 60 * 60_000 })))[0].status, 'unknown');
  mock.finishMode = null;
  mock.reels[0].status = { video_status: 'error' };
  const [second] = await p.run(fb({ settleMs: 60 * 60_000 }));
  assert.equal(second.status, 'done', 'no settle wait after a confirmed failure');
  assert.equal(mock.reels.length, 2);
  assert.ok(p.log().some((l) => l.state === 'failed' && l.refused === true && /could not process/.test(l.detail)));
});

test('the lookup reads every page of reels before it says "not there"', async () => {
  const p = await project();
  p.approve();
  mock.reels.push({ id: '50', description: key, status: { video_status: 'ready' } });
  for (let i = 0; i < 60; i += 1) mock.reels.push({ id: String(100 + i), description: 'another reel', status: { video_status: 'ready' } });
  assert.equal((await p.run())[0].status, 'done');
  assert.equal(starts().length, 0);
  assert.equal(p.publication().remoteId, '50');
  const few = fb({ maxPages: 1 });
  assert.deepEqual(await few.find(key, { accessToken: p.pageToken, env: p.env }), { detail: 'the Page has more reels than this lookup reads' });
});

test('the post cap: 25 in 24 hours by default, raisable to 30, never above', async () => {
  const p = await project();
  p.approve();
  const file = join(p.env.SHORTFORGE_HOME, 'quota-facebook.json');
  const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  writeFileSync(file, JSON.stringify({ posts: Array(25).fill(hourAgo) }));
  const [full] = await p.run();
  assert.equal(full.status, 'waiting');
  assert.match(full.detail, /facebook post cap reached: a post would be post 26 in 24 hours, and the cap is 25/);
  assert.equal(starts().length, 0);
  assert.ok(!p.log().some((l) => l.state), 'not an attempt');

  const [high] = await p.run(fb(), { SHORTFORGE_FACEBOOK_POST_CAP: '31' });
  assert.equal(high.status, 'waiting');
  assert.match(high.detail, /SHORTFORGE_FACEBOOK_POST_CAP is 31, above Meta's limit of 30/);
  assert.throws(() => fb().reserve({ env: { ...p.env, SHORTFORGE_FACEBOOK_POST_CAP: '31' } }), /above Meta's limit of 30/);

  const [raised] = await p.run(fb(), { SHORTFORGE_FACEBOOK_POST_CAP: '30' });
  assert.equal(raised.status, 'done', raised.detail);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).posts.length, 26);

  // A post older than 24 hours leaves the window.
  const dayAgo = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
  writeFileSync(file, JSON.stringify({ posts: Array(25).fill(dayAgo) }));
  assert.doesNotThrow(() => fb().reserve({ env: p.env }));
  writeFileSync(file, '{"posts": 3}');
  assert.throws(() => fb().reserve({ env: p.env }), /cannot read .*quota-facebook\.json/);
});

test('Meta\'s usage header pauses every call until it recovers', async () => {
  assert.equal(backoffFrom(JSON.stringify({ 1: [{ type: 'pages', call_count: 40, total_cputime: 10, total_time: 12, estimated_time_to_regain_access: 0 }] })), 0);
  assert.equal(backoffFrom(JSON.stringify({ 1: [{ call_count: 96 }] })), 5);
  assert.equal(backoffFrom(JSON.stringify({ 1: [{ call_count: 100, estimated_time_to_regain_access: 17 }] })), 17);
  assert.equal(backoffFrom('not json'), 0);

  const p = await project();
  p.approve();
  mock.usage = { [PAGE.id]: [{ type: 'pages', call_count: 99, total_cputime: 20, total_time: 30, estimated_time_to_regain_access: 12 }] };
  const [first] = await p.run();
  assert.equal(first.status, 'waiting');
  assert.match(first.detail, /slow down/);
  mock.usage = null;
  const calls = mock.requests.length;
  const [second] = await p.run();
  assert.equal(second.status, 'waiting');
  assert.match(second.detail, /slow down: no facebook call before/);
  assert.equal(mock.requests.length, calls, 'nothing reached Meta during the pause');
  assert.equal(starts().length, 0);
});

test('the spec is checked locally: length, 9:16, codecs, MP4', async () => {
  assert.deepEqual(probeMp4(video), { seconds: 20, width: 1080, height: 1920, video: 'avc1', audio: 'mp4a' });
  assert.equal(specProblem(video), null);
  assert.equal(specProblem(mp4({ video: 'hvc1', audio: null })), null, 'H.265 without audio is fine');
  const cases = [
    [mp4({ seconds: 2 }), /3 to 90 seconds; this video lasts 2\.0/],
    [mp4({ seconds: 91 }), /3 to 90 seconds; this video lasts 91\.0/],
    [mp4({ width: 1080, height: 1080 }), /9:16; this video is 1080x1080/],
    [mp4({ video: 'vp09' }), /H\.264 or H\.265 video, not vp09/],
    [mp4({ audio: 'Opus' }), /AAC audio, not Opus/],
    [Buffer.from('not a video'), /not an MP4/],
    // A moov whose mvhd is cut short: unreadable, not a crash.
    [Buffer.concat([mp4().subarray(0, 16), Buffer.from([0, 0, 0, 24]), Buffer.from('moov'), Buffer.from([0, 0, 0, 16]), Buffer.from('mvhd'), Buffer.alloc(8)]), /not an MP4/],
  ];
  for (const [file, reason] of cases) {
    assert.match(specProblem(file), reason);
    const p = await project({ file });
    p.approve();
    const [r] = await p.run();
    assert.equal(r.status, 'waiting', String(reason));
    assert.match(r.detail, reason);
  }
  assert.equal(starts().length, 0, 'nothing was sent for a file Facebook would refuse');
  assert.equal(mock.requests.filter((r) => r.path.startsWith('/video-upload/')).length, 0);
});

test('secrets never reach a log, a result or an error, even when Meta echoes them', async () => {
  const p = await project();
  p.approve();
  mock.fail[`/v27.0/${PAGE.id}/video_reels`] = 'POST 400';
  const [r] = await p.run();
  assert.equal(r.status, 'failed');
  noSecrets(JSON.stringify(r));
  noSecrets(p.readAll());
  assert.equal(credentialIn(`page token: ${p.pageToken}`), 'a Meta access token', 'check flags a pasted Meta token');
  assert.equal(credentialIn(`app_secret = ${'0123456789abcdef'.repeat(2)}`) !== null, true, 'and an app secret');
});

test('a revoked token stops with a clear error and sends nothing', async () => {
  const p = await project();
  p.approve();
  mock.pageTokens.delete(p.pageToken);
  const [r] = await p.run();
  assert.equal(r.status, 'waiting');
  assert.match(r.detail, /OAuthException 190.*disconnect facebook --force/);
  assert.equal(starts().length, 0);
  noSecrets(r.detail);
});

test('disconnect removes the app\'s permissions with the app token, then forgets the connection', async () => {
  const p = await project();
  const { revoked } = await disconnect(p.root, 'facebook', { env: p.env, store: p.store, provider: fb() });
  assert.equal(revoked, true);
  assert.deepEqual(mock.revoked, [`/v27.0/${USER}/permissions`]);
  const call = mock.requests.find((r) => r.method === 'DELETE');
  assert.equal(call.headers.authorization, `OAuth ${mock.appId}|${mock.appSecret}`);
  assert.equal(await p.store.load('facebook'), null);
  noSecrets(readFileSync(join(p.root, 'memory', 'actions.log'), 'utf8'));
});
