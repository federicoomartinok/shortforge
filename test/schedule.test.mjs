// Policy, action log and the local scheduler, against a local mock.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanUrl, logAction, readActions } from '../cli/lib/actions.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { actionKey, transition } from '../cli/lib/external.mjs';
import { init } from '../cli/lib/init.mjs';
import { loadPolicy } from '../cli/lib/policy.mjs';
import { runDue, schedule } from '../cli/lib/schedule.mjs';
import fake from '../providers/social/fake.mjs';
import { tokenStore } from '../providers/social/store.mjs';
import { mockNetwork } from './fixtures/oauth/mock-server.mjs';

const mock = await mockNetwork();
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-schedule-'))) - 1];
after(() => {
  mock.close();
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => Object.assign(mock, { rotate: false, fail: {}, uploads: [], upload: null }));

const past = '2026-01-01T10:00:00Z';
const passes = () => ({ errors: [], notes: [] });
const video = Buffer.from('not really a video');
const sha = createHash('sha256').update(video).digest('hex');
const sha1 = createHash('sha1').update(video).digest('hex');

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
  const env = { SHORTFORGE_HOME: temp(), SHORTFORGE_ALLOW_PLAIN_FILE: '1', SHORTFORGE_KEYCHAIN: 'off', SHORTFORGE_FAKE_URL: mock.url };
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
    run: (provider) => runDue(root, { env, store, check, ...(provider && { providerFor: () => provider }) }),
    publication: () => JSON.parse(read('work/a/publication.json')).results[0],
    states: () => read('work/a/actions.log').trim().split('\n').map(JSON.parse).filter((l) => l.state).map((l) => l.state),
    schedule: (options = {}) => schedule(root, 'a', { at: past, network: 'fake', env, ask: async (q) => assert.fail(`asked: ${q}`), ...options }),
    entry: () => JSON.parse(read('work/a/schedule.json')).entries[0],
    approve: (change = {}) => writeFileSync(join(item, 'approval.json'), JSON.stringify({
      id: 'a', approvedBy: 'owner', approvedAt: past, video: 'out/video.mp4', videoSha1: sha1, videoSha256: sha, platforms: ['fake'], ...change,
    })),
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

test('under approve, nothing is sent without an approval of this video', async () => {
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
  await waits(/approval\.json is not valid/);
  p.approve({ platforms: ['youtube'] });
  await waits(/does not include fake/);
  p.approve({ videoSha256: '0'.repeat(64) });
  await waits(/changed after approval/);
  p.approve({ videoSha1: '0'.repeat(40) });
  await waits(/changed after approval/);
  p.approve();
  const [result] = await p.run();
  assert.deepEqual([result.status, result.url], ['done', 'https://video.example.com/watch?v=v1']);
  assert.deepEqual(mock.uploads, [{ id: 'a', visibility: 'private', key: actionKey({ id: 'a', videoSha256: sha, network: 'fake' }), bytes: video.length }]);
  assert.equal(p.entry().status, 'done');
});

test('under auto, no approval is needed, and the item log says who decided', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  assert.equal((await p.run())[0].status, 'done');
  const lines = p.read('work/a/actions.log').trim().split('\n').map(JSON.parse);
  const sent = lines.at(-1);
  assert.deepEqual([sent.who, sent.action, sent.network, sent.state, sent.url], ['policy:auto', 'publish', 'fake', 'confirmed', 'https://video.example.com/watch?v=v1']);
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
  const [sent] = await p.run();
  assert.equal(sent.status, 'done', sent.detail);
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

test('a lost answer: the lookup finds the video, so there is exactly one upload', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'lost';
  const [first] = await p.run();
  assert.equal(first.status, 'unknown');
  assert.equal(p.entry().status, 'unknown');
  assert.deepEqual([p.publication().status, p.publication().state, p.publication().url], ['unknown', 'unknown', undefined]);
  mock.upload = null;
  const [second] = await p.run();
  assert.deepEqual([second.status, second.url], ['done', 'https://video.example.com/watch?v=v1']);
  assert.equal(mock.uploads.length, 1);
  assert.deepEqual(p.states(), ['planned', 'submitted', 'unknown', 'confirmed']);
  assert.deepEqual([p.publication().status, p.publication().state], ['uploaded', 'confirmed']);
});

test('a timeout, then a reconcile: exactly one upload', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'hang';
  const [first] = await p.run({ ...fake, uploadTimeoutMs: 300 });
  assert.equal(first.status, 'unknown');
  mock.upload = null;
  assert.equal((await p.run())[0].status, 'done');
  assert.equal(mock.uploads.length, 1);
});

test('only a proven absence is retried', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'dropped';
  await p.run();
  mock.upload = null;
  const unsure = async (provider, reason) => {
    const [result] = await p.run(provider);
    assert.equal(result.status, 'unknown');
    assert.match(result.detail, reason);
    assert.equal(mock.uploads.length, 0);
    assert.equal(p.publication().status, 'unknown');
  };
  await unsure({ ...fake, find: async () => { throw new Error('offline'); } }, /lookup failed/);
  await unsure({ ...fake, find: async () => ({}) }, /could not tell/);
  await unsure({ ...fake, find: undefined }, /cannot be searched/);
  await unsure({ ...fake, settleMs: 3_600_000 }, /too soon/);
  await unsure({ ...fake, settleMs: undefined }, /too soon/);
  assert.equal((await p.run())[0].status, 'done');
  assert.equal(mock.uploads.length, 1);
  assert.deepEqual(p.states(), ['planned', 'submitted', 'unknown', 'failed', 'planned', 'submitted', 'confirmed']);
});

test('a proven absence is not retried past the gates', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'dropped';
  await p.run();
  mock.upload = null;
  p.review({ verdict: 'fail' });
  assert.match((await p.run())[0].detail, /rejected/);
  assert.equal(p.publication().status, 'failed');
  assert.equal(mock.uploads.length, 0);
});

test('retries are capped, and only a person can allow more', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'dropped';
  for (let i = 0; i < 3; i += 1) assert.equal((await p.run())[0].status, 'unknown');
  const [capped] = await p.run();
  assert.equal(capped.status, 'failed');
  assert.match(capped.detail, /3 times/);
  assert.equal(p.states().filter((s) => s === 'submitted').length, 3);
  mock.upload = null;
  // Scheduling again, which an agent may do, does not reset the count.
  await p.schedule();
  assert.equal((await p.run())[0].status, 'failed');
  await assert.rejects(p.schedule({ confirmAbsent: true, ask: async () => 'yes' }), /not scheduled/);
  await assert.rejects(schedule(p.root, 'a', { at: past, network: 'fake', env: p.env, confirmAbsent: true }), /interactive terminal/);
  assert.equal(mock.uploads.length, 0);
  await p.schedule({ confirmAbsent: true, ask: async () => 'not there' });
  assert.equal((await p.run())[0].status, 'done');
  assert.equal(mock.uploads.length, 1);
});

test('an attempt on a video rendered again since is settled first', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'lost';
  await p.run();
  mock.upload = null;
  writeFileSync(join(p.item, 'out', 'video.mp4'), 'a new render');
  const [result] = await p.run();
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /earlier attempt is on fake/);
  assert.equal(mock.uploads.length, 1);
});

test('a refusal by the network is failed, and scheduling again sends it', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.fail = { '/upload': 400 };
  assert.equal((await p.run())[0].status, 'failed');
  assert.equal(p.publication().status, 'failed');
  mock.fail = {};
  assert.deepEqual(await p.run(), []);
  await p.schedule();
  assert.equal((await p.run())[0].status, 'done');
});

test('a later failure does not erase what is already on the network', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  await p.run();
  writeFileSync(join(p.item, 'out', 'video.mp4'), 'a new render');
  const next = createHash('sha256').update('a new render').digest('hex');
  p.review({ videoSha256: next });
  writeFileSync(join(p.item, 'schedule.json'), JSON.stringify({ id: 'a', entries: [{ network: 'fake', at: past, status: 'pending' }] }));
  mock.fail = { '/upload': 400 };
  await p.run();
  const { results } = JSON.parse(p.read('work/a/publication.json'));
  assert.deepEqual(results.map((r) => r.status), ['uploaded', 'failed']);
  assert.equal(checkWork(p.root, { env: p.env }).errors.filter((e) => e.includes('publication.json')).length, 0);
});

const lose = (p, ...files) => files.forEach((file) => rmSync(join(p.root, file), { force: true }));
const sendLost = async (options = { policy: auto }) => {
  const p = await project(options);
  if (!options.policy) p.approve();
  await p.schedule();
  mock.upload = 'lost';
  await p.run();
  mock.upload = null;
  return p;
};

test('a lost memory log, or every local record, does not upload twice', async () => {
  for (const files of [
    ['memory/actions.log'],
    ['memory/actions.log', 'work/a/actions.log'],
    ['memory/actions.log', 'work/a/actions.log', 'work/a/publication.json'],
  ]) {
    mock.uploads = [];
    const p = await sendLost();
    lose(p, ...files);
    assert.equal((await p.run())[0].status, 'done', files.join());
    assert.equal(mock.uploads.length, 1, files.join());
  }
  // Even a fresh entry, with nothing left locally, asks the network first.
  mock.uploads = [];
  const p = await sendLost();
  lose(p, 'memory/actions.log', 'work/a/actions.log', 'work/a/publication.json', 'work/a/schedule.json');
  await p.schedule();
  assert.equal((await p.run())[0].status, 'done');
  assert.equal(mock.uploads.length, 1);
});

test('records lost and the video not listed: it waits for a person', async () => {
  const p = await sendLost();
  mock.uploads = []; // the network does not list it (yet)
  lose(p, 'memory/actions.log', 'work/a/actions.log');
  const waits = async () => {
    const [result] = await p.run();
    assert.equal(result.status, 'unknown');
    assert.match(result.detail, /no record explains it/);
    assert.equal(mock.uploads.length, 0);
  };
  await waits(); // publication.json and the entry still show it
  lose(p, 'work/a/publication.json');
  await p.schedule(); // scheduling again does not forget it
  await waits();
  await p.schedule({ confirmAbsent: true, ask: async () => 'not there' });
  assert.equal((await p.run())[0].status, 'done');
});

test('records without a key, as written before, never count as absent', async () => {
  for (const result of ['ok', 'sending', 'unknown', 'failed', 'not-published']) {
    const p = await project({ policy: auto });
    logAction(p.root, { who: 'policy:auto', action: 'publish', network: 'fake', id: 'a', result, videoSha256: sha });
    await p.schedule();
    const [held] = await p.run();
    assert.equal(held.status, 'unknown', result);
    assert.match(held.detail, /without a key/);
    assert.equal(mock.uploads.length, 0, result);
  }
});

test('nothing is sent when the network cannot be asked first', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  for (const find of [undefined, async () => ({}), async () => { throw new Error('offline'); }]) {
    const [result] = await p.run({ ...fake, find });
    assert.equal(result.status, 'waiting');
    assert.equal(mock.uploads.length, 0);
  }
  await p.schedule({ confirmAbsent: true, ask: async () => 'not there' });
  assert.equal((await p.run({ ...fake, find: undefined }))[0].status, 'done');
});

test('reconciling never sends without the approval of this exact video', async () => {
  for (const [change, reason] of [
    [(p) => lose(p, 'work/a/approval.json'), /needs your approval|without a valid approval/],
    [(p) => p.approve({ videoSha256: '0'.repeat(64) }), /check" fails|changed after approval/],
    [(p) => p.approve({ platforms: ['youtube'] }), /does not include fake|check" fails/],
  ]) {
    mock.uploads = [];
    const p = await project();
    p.approve();
    await p.schedule();
    mock.upload = 'dropped';
    await p.run();
    mock.upload = null;
    change(p);
    const [result] = await p.run(); // proven absent, but the gate still applies
    assert.equal(result.status, 'waiting');
    assert.match(result.detail, reason);
    assert.equal(mock.uploads.length, 0);
  }
});

test('reconciling never sends other bytes than the approved ones', async () => {
  const p = await project();
  p.approve();
  await p.schedule();
  mock.upload = 'dropped';
  await p.run();
  mock.upload = null;
  writeFileSync(join(p.item, 'out', 'video.mp4'), 'edited after approval');
  assert.match((await p.run())[0].detail, /changed after approval/);
  assert.equal(mock.uploads.length, 0);
});

test('under approve, a logged upload does not replace approval.json', async () => {
  const p = await sendLost({});
  const errors = () => checkWork(p.root, { env: p.env }).errors.join('\n');
  assert.doesNotMatch(errors(), /publication\.json/);
  lose(p, 'work/a/approval.json');
  assert.match(errors(), /publication\.json: exists without a valid approval/);
});

test('a video listed by hand is not sent, and the record is kept', async () => {
  const p = await project({ policy: auto });
  const hand = { platform: 'fake', status: 'published', at: past, videoSha256: sha };
  writeFileSync(join(p.item, 'publication.json'), JSON.stringify({ id: 'a', results: [hand] }));
  await p.schedule();
  assert.match((await p.run())[0].detail, /already lists/);
  assert.equal(mock.uploads.length, 0);
  assert.deepEqual(p.publication(), hand);
});

test('confirming absence never touches a confirmed upload, and a renamed copy keeps the count', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'dropped';
  await p.run();
  await p.run();
  mock.upload = null;
  await p.run();
  assert.equal(p.entry().status, 'done');
  await assert.rejects(p.schedule({ confirmAbsent: true }), /already "done"/);
  lose(p, 'work/a/schedule.json');
  await assert.rejects(p.schedule({ confirmAbsent: true }), /nothing to confirm|asked/);
  assert.equal(p.publication().status, 'uploaded');

  mock.uploads = [];
  const capped = await project({ policy: auto });
  for (let i = 0; i < 3; i += 1) {
    transition(capped.root, { who: 'policy:auto', action: 'publish', network: 'fake', id: 'old-name', key: actionKey({ id: 'old-name', videoSha256: sha, network: 'fake' }), videoSha256: sha, state: 'submitted' });
  }
  transition(capped.root, { who: 'cli', action: 'publish', network: 'fake', id: 'old-name', key: actionKey({ id: 'old-name', videoSha256: sha, network: 'fake' }), videoSha256: sha, state: 'failed' });
  await capped.schedule();
  assert.match((await capped.run())[0].detail, /3 times/);
});

test('merging the logs keeps repeated lines and does not count one twice', () => {
  const root = temp();
  const now = new Date(past);
  const line = { who: 'cli', action: 'publish', network: 'fake', id: 'a', result: 'ok' };
  mkdirSync(join(root, 'work', 'a'), { recursive: true });
  for (let i = 0; i < 3; i += 1) logAction(root, line, now);
  assert.equal(readActions(root).length, 3);
  rmSync(join(root, 'memory', 'actions.log'));
  assert.equal(readActions(root).length, 3);
});

test('a line cut short by a crash does not swallow the next one', () => {
  const root = temp();
  mkdirSync(join(root, 'memory'));
  writeFileSync(join(root, 'memory', 'actions.log'), '{"at":"2026-01-01T');
  logAction(root, { who: 'cli', action: 'connect', network: 'fake', result: 'ok' });
  assert.equal(JSON.parse(readFileSync(join(root, 'memory', 'actions.log'), 'utf8').trim().split('\n')[1]).result, 'ok');
});

test('check accepts what the scheduler recorded, and nothing claimed beyond the log', async () => {
  const p = await project({ policy: auto });
  await p.schedule();
  mock.upload = 'lost';
  await p.run();
  const errors = () => checkWork(p.root, { env: p.env }).errors.filter((e) => e.includes('publication.json')).join('\n');
  assert.equal(errors(), '');
  const claim = (change) => writeFileSync(join(p.item, 'publication.json'), JSON.stringify({ id: 'a', results: [{ ...p.publication(), ...change }] }));
  claim({ status: 'published' });
  assert.match(errors(), /status/);
  claim({ status: 'published', state: undefined });
  assert.match(errors(), /does not confirm it/);
  claim({ status: 'unknown', state: 'unknown', key: undefined });
  assert.match(errors(), /without a valid approval/);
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

test('a run that died while sending is looked up, not resent', async () => {
  const p = await project({ policy: auto });
  const key = actionKey({ id: 'a', videoSha256: sha, network: 'fake' });
  transition(p.root, { who: 'policy:auto', action: 'publish', network: 'fake', id: 'a', key, videoSha256: sha, state: 'submitted' });
  mock.uploads.push({ key });
  writeFileSync(join(p.item, 'schedule.json'), JSON.stringify({ id: 'a', entries: [{ network: 'fake', at: past, status: 'running' }] }));
  assert.equal((await p.run())[0].status, 'done');
  assert.equal(mock.uploads.length, 1);
});

test('two runs at once: the second refuses', async () => {
  const p = await project({ policy: auto });
  writeFileSync(join(p.env.SHORTFORGE_HOME, 'connections.lock'), '');
  await assert.rejects(p.run(), /another ShortForge command/);
  await assert.rejects(p.schedule(), /another ShortForge command/);
});

test('two runs on one project with different SHORTFORGE_HOME folders: the second refuses', async () => {
  const p = await project({ policy: auto });
  const lock = join(p.root, 'memory', 'actions.lock');
  writeFileSync(lock, ''); // a run from another home is publishing
  await assert.rejects(p.run(), /publishing from this project/);
  await assert.rejects(p.schedule(), /publishing from this project/);
  assert.equal(existsSync(join(p.env.SHORTFORGE_HOME, 'connections.lock')), false, 'the user lock is released');
  rmSync(lock);
  await p.schedule();
  assert.equal(existsSync(lock), false, 'the project lock is released after a run');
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
  assert.equal(result.status, 'unknown');
  assert.equal(p.entry().status, 'unknown');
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
