// Policy, action log and the local scheduler, against a local mock.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanUrl, logAction } from '../cli/lib/actions.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { init } from '../cli/lib/init.mjs';
import { loadPolicy } from '../cli/lib/policy.mjs';
import { runDue, schedule } from '../cli/lib/schedule.mjs';
import { seal } from '../cli/lib/seal.mjs';
import { tokenStore } from '../providers/social/store.mjs';
import { mockNetwork } from './fixtures/oauth/mock-server.mjs';

const mock = await mockNetwork();
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-schedule-'))) - 1];
after(() => {
  mock.close();
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => Object.assign(mock, { rotate: false, fail: {}, uploads: [] }));

const past = '2026-01-01T10:00:00Z';
const passes = () => ({ errors: [], notes: [] });
const video = Buffer.from('not really a video');
const sha = createHash('sha256').update(video).digest('hex');

async function project({ policy, levels = ['publish'], check = passes, qa = 'pass' } = {}) {
  const root = temp();
  init(root);
  const item = join(root, 'work', 'a');
  mkdirSync(join(item, 'out'), { recursive: true });
  writeFileSync(join(item, 'out', 'video.mp4'), video);
  writeFileSync(join(item, 'state.json'), JSON.stringify({ id: 'a', step: 'scheduled', owner: null, blocked: null, updatedAt: past }));
  if (policy) writeFileSync(join(root, 'channel', 'policy.yaml'), policy);
  const review = (change = {}) => writeFileSync(join(item, 'qa-report.json'), JSON.stringify({
    id: 'a', video: 'out/video.mp4', videoSha256: sha, verdict: 'pass', checks: [{ question: 'q', answer: 'yes', evidence: 'e' }], ...change,
  }));
  if (qa) review({ verdict: qa });
  // Own approval key and token file: never the user's.
  const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_KEYCHAIN: 'off', SHORTFORGE_FAKE_URL: mock.url };
  const store = tokenStore({ env, projectDir: root, warn: () => {} });
  const refreshToken = `refresh-${root.slice(-6)}-0123456789`;
  mock.refreshTokens.set(refreshToken, 'fake.upload');
  mock.issued.push(refreshToken);
  await store.save('fake', { refreshToken, clientId: 'demo-client', account: 'Demo Channel', levels });
  const read = (file) => readFileSync(join(root, file), 'utf8');
  return {
    root,
    item,
    store,
    read,
    env,
    review,
    run: () => runDue(root, { env, store, check }),
    schedule: (options = {}) => schedule(root, 'a', { at: past, network: 'fake', env, ask: async (q) => assert.fail(`asked: ${q}`), ...options }),
    entry: () => JSON.parse(read('work/a/schedule.json')).entries[0],
    approve: (change = {}) => writeFileSync(join(item, 'approval.json'), JSON.stringify(seal({
      id: 'a', approvedBy: 'owner', approvedAt: past, video: 'out/video.mp4', videoSha256: sha, platforms: ['fake'], ...change,
    }, env))),
  };
}

const auto = 'networks:\n  fake:\n    publish: auto\n';
const noSecrets = (text) => {
  for (const secret of mock.issued) assert.ok(!text.includes(secret), `a token appears in: ${text}`);
};

test('policy: approve by default, auto only where written', () => {
  const root = temp();
  init(root);
  assert.equal(loadPolicy(root)('fake', 'publish'), 'approve');
  writeFileSync(join(root, 'channel', 'policy.yaml'), auto);
  const policy = loadPolicy(root);
  assert.equal(policy('fake', 'publish'), 'auto');
  assert.equal(policy('fake', 'reply'), 'approve');
  assert.equal(policy('youtube', 'publish'), 'approve');
});

test('policy: a typo or bad value is an error, reported by check', () => {
  const root = temp();
  init(root);
  for (const bad of ['networks:\n  fake:\n    publsh: auto\n', 'networks:\n  fke:\n    publish: auto\n', 'networks:\n  fake:\n    publish: yes\n', 'publish: auto\n', ': :']) {
    writeFileSync(join(root, 'channel', 'policy.yaml'), bad);
    assert.throws(() => loadPolicy(root), /channel\/policy\.yaml/, bad);
    assert.match(checkWork(root).errors.join('\n'), /channel\/policy\.yaml/, bad);
  }
});

test('under approve, nothing is sent without a sealed approval of this video', async () => {
  const p = await project();
  await p.schedule();
  const waits = async (reason) => {
    const [result] = await p.run();
    assert.equal(result.status, 'waiting');
    assert.match(result.detail, reason);
    assert.equal(mock.uploads.length, 0);
  };
  await waits(/needs your approval/);
  writeFileSync(join(p.item, 'approval.json'), JSON.stringify({ id: 'a', approvedBy: 'x', approvedAt: past, video: 'out/video.mp4', videoSha256: sha, platforms: ['fake'] }));
  await waits(/cannot be verified|not written by "shortforge approve"/);
  p.approve({ platforms: ['youtube'] });
  await waits(/does not include fake/);
  p.approve({ videoSha256: '0'.repeat(64) });
  await waits(/changed after approval/);
  p.approve();
  const [result] = await p.run();
  assert.deepEqual([result.status, result.url], ['done', 'https://video.example.com/watch?v=v1']);
  assert.deepEqual(mock.uploads, [{ id: 'a', visibility: 'private', bytes: video.length }]);
  assert.equal(p.entry().status, 'done');
});

test('under auto, no approval is needed, and the item log says who decided', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  assert.equal((await p.run())[0].status, 'done');
  const lines = p.read('work/a/actions.log').trim().split('\n').map(JSON.parse);
  const sent = lines.at(-1);
  assert.deepEqual([sent.who, sent.action, sent.network, sent.result, sent.url], ['policy:auto', 'publish', 'fake', 'ok', 'https://video.example.com/watch?v=v1']);
  assert.ok(Date.parse(sent.at));
  assert.ok(p.read('memory/actions.log').includes(sent.at));
  noSecrets(p.read('memory/actions.log') + p.read('work/a/schedule.json'));
});

test('auto still needs the checks to pass, and never sends a silent draft', async () => {
  for (const [check, reason] of [
    [() => ({ errors: ['work/a/script.json: nope'], notes: [] }), /check" fails/],
    [() => ({ errors: [], notes: ['work/a: silent draft: loudness not checked'] }), /silent draft/],
    [checkWork, /check" fails/], // the real check: these bytes are not a video
  ]) {
    const p = await project({ policy: auto, check });
    await p.schedule();
    assert.match((await p.run())[0].detail, reason);
    assert.equal(mock.uploads.length, 0);
  }
});

test('auto never sends a video that blind QA rejected, did not see or never reviewed', async () => {
  const p = await project({ policy: auto, qa: null });
  await p.schedule();
  const waits = async (reason) => {
    assert.match((await p.run())[0].detail, reason);
    assert.equal(mock.uploads.length, 0);
  };
  await waits(/needs a valid qa-report/);
  p.review({ verdict: 'fail' });
  await waits(/rejected/);
  p.review({ checks: [{ question: 'q', answer: 'no', evidence: 'e', blocking: true }] });
  await waits(/rejected/);
  p.review({ videoSha256: '0'.repeat(64) });
  await waits(/not about this video/);
  p.review({ videoSha256: undefined });
  await waits(/not about this video/);
  p.review();
  assert.equal((await p.run())[0].status, 'done');
});

test('a discarded item is never sent, approved or auto', async () => {
  for (const policy of [auto, undefined]) {
    const p = await project({ policy });
    p.approve();
    writeFileSync(join(p.item, 'state.json'), JSON.stringify({ id: 'a', step: 'discarded', owner: null, blocked: null, updatedAt: past }));
    await p.schedule();
    assert.match((await p.run())[0].detail, /discarded/);
  }
  assert.equal(mock.uploads.length, 0);
});

test('a video re-rendered during the check is not sent', async () => {
  let item;
  const p = await project({ policy: auto, check: () => { writeFileSync(join(item, 'out', 'video.mp4'), 'another'); return passes(); } });
  ({ item } = p);
  await p.schedule();
  assert.match((await p.run())[0].detail, /changed while/);
  assert.equal(mock.uploads.length, 0);
});

test('after an attempt with no answer, only a person can say it did not arrive', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.fail = { '/upload': 503 };
  await p.run();
  mock.fail = {};
  // Editing the schedule back does not resend it.
  writeFileSync(join(p.item, 'schedule.json'), JSON.stringify({ id: 'a', entries: [{ network: 'fake', at: past, status: 'pending' }] }));
  assert.match((await p.run())[0].detail, /got no answer/);
  await assert.rejects(p.schedule({ ask: async () => 'yes' }), /not scheduled/);
  await assert.rejects(schedule(p.root, 'a', { at: past, network: 'fake', env: p.env }), /interactive terminal/);
  assert.equal(mock.uploads.length, 0);
  await p.schedule({ ask: async () => 'not there' });
  assert.equal((await p.run())[0].status, 'done');
});

test('a refusal by the network needs no confirmation', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.fail = { '/upload': 400 };
  await p.run();
  mock.fail = {};
  await p.schedule();
  assert.equal((await p.run())[0].status, 'done');
});

test('no publish permission or a blocked item: nothing is sent', async () => {
  const reader = await project({ policy: auto, levels: ['read'] });
  await reader.schedule();
  assert.match((await reader.run())[0].detail, /no "publish" permission/);

  const held = await project({ policy: auto });
  writeFileSync(join(held.item, 'state.json'), JSON.stringify({ id: 'a', step: 'scheduled', owner: null, blocked: 'rights', updatedAt: past }));
  await held.schedule();
  assert.match((await held.run())[0].detail, /blocked: rights/);
  assert.equal(mock.uploads.length, 0);
});

test('not due yet, sent once, and never twice even if schedule.json is edited back', async () => {
  const p = await project({ policy: auto });
  await p.schedule({ at: '2999-01-01T00:00:00+02:00' });
  assert.deepEqual(await p.run(), []);
  await p.schedule();
  await p.run();
  assert.deepEqual(await p.run(), []);
  await assert.rejects(p.schedule(), /already "done"/);
  writeFileSync(join(p.item, 'schedule.json'), JSON.stringify({ id: 'a', entries: [{ network: 'fake', at: past, status: 'pending' }] }));
  assert.match((await p.run())[0].detail, /already published/);
  assert.equal(mock.uploads.length, 1);
});

test('a run that died while sending is not retried', async () => {
  const p = await project({ policy: auto });
  writeFileSync(join(p.item, 'schedule.json'), JSON.stringify({ id: 'a', entries: [{ network: 'fake', at: past, status: 'running' }] }));
  assert.equal((await p.run())[0].status, 'failed');
  assert.equal(mock.uploads.length, 0);
});

test('two runs at once: the second refuses', async () => {
  const p = await project({ policy: auto });
  writeFileSync(join(p.env.SHORTFORGE_HOME, 'connections.lock'), '');
  await assert.rejects(p.run(), /another ShortForge command/);
  await assert.rejects(p.schedule(), /another ShortForge command/);
});

test('failures are recorded without the credentials the server echoed', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.fail['/token'] = 400;
  assert.equal((await p.run())[0].status, 'waiting', 'a failed refresh sends nothing, so it can be retried');
  await p.run();
  assert.equal(p.read('memory/actions.log').match(/"waiting"/g).length, 1, 'logged once per reason');
  mock.fail = { '/upload': 500 };
  const [result] = await p.run();
  assert.equal(result.status, 'failed');
  assert.equal(p.entry().status, 'failed');
  noSecrets(JSON.stringify(result) + p.read('memory/actions.log') + p.read('work/a/actions.log') + p.read('work/a/schedule.json'));
});

test('a rotated refresh token replaces the stored one', async () => {
  const p = await project({ policy: auto });
  const before = (await p.store.load('fake')).refreshToken;
  mock.rotate = true;
  await p.schedule();
  await p.run();
  const now = (await p.store.load('fake')).refreshToken;
  assert.notEqual(now, before);
  assert.ok(mock.refreshTokens.has(now));
});

test('schedule needs a zone, a known network and an existing item', async () => {
  const p = await project();
  await assert.rejects(p.schedule({ at: '2027-01-01T10:00:00' }), /with a zone/);
  await assert.rejects(p.schedule({ network: 'nowhere' }), /unknown network/);
  await assert.rejects(schedule(p.root, 'b', { at: past, network: 'fake', env: p.env }), /no such work item/);
  assert.ok(!existsSync(join(p.item, 'schedule.json')));
});

test('the action log drops credentials from links and details', () => {
  const root = temp();
  const secret = `ya29.${'aB3_'.repeat(20)}`;
  assert.equal(cleanUrl('https://user:pw@example.com/v?v=1&access_token=abc#x'), 'https://example.com/v?v=1');
  assert.equal(cleanUrl('javascript:alert(1)'), undefined);
  logAction(root, { who: 'cli', action: 'publish', network: 'fake', result: 'failed', detail: `bad ${secret}`, url: `https://example.com/${secret}` });
  assert.ok(!readFileSync(join(root, 'memory', 'actions.log'), 'utf8').includes(secret.slice(5, 20)));
});
