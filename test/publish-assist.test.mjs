// Publish packet and its log line: offline, no browser, no network, no accounts.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { audit } from '../cli/lib/audit.mjs';
import { formatPacket, logAssist, publishPacket } from '../cli/lib/publish-assist.mjs';
import { reportedBlind } from '../cli/lib/qa.mjs';
import { TOOLS } from '../cli/lib/sync.mjs';

const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-assist-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });
// The real check analyzes the video with ffmpeg; most tests stand in for it.
const clean = () => ({ errors: [] });
const sha1 = (text) => createHash('sha1').update(text).digest('hex');
const sha = (text) => createHash('sha256').update(text).digest('hex');

const PLAN = {
  id: 'demo',
  posts: [
    { platform: 'youtube', title: 'Rain on glass', description: 'A short film.', tags: ['rain', '#glass', ' ', 'rain'], visibility: 'private' },
    { platform: 'tiktok', title: 'Rain on glass', description: 'Short cut.', tags: ['rain'], visibility: 'draft', scheduledAt: '2027-01-31T18:00:00-03:00' },
    { platform: 'facebook', title: 'Rain on glass', visibility: 'draft' },
    { platform: 'instagram', title: 'Rain on glass', visibility: 'draft' },
  ],
};

function setup({ platforms = ['youtube', 'tiktok', 'facebook', 'instagram'], plan = PLAN } = {}) {
  const root = temp();
  const env = { SHORTFORGE_HOME: temp() };
  const item = join(root, 'work', 'demo');
  mkdirSync(join(item, 'out'), { recursive: true });
  const video = 'not a real video, just bytes';
  writeFileSync(join(item, 'out', 'video.mp4'), video);
  const planText = JSON.stringify(plan);
  writeFileSync(join(item, 'publish-plan.json'), planText);
  writeFileSync(join(item, 'state.json'), JSON.stringify({ id: 'demo', step: 'scripted', owner: null, blocked: null, updatedAt: '2027-01-01T00:00:00Z', evidence: { step: 'scripted', kind: 'check', ref: 'shortforge check: 0 errors' } }));
  const qa = (change = {}) => writeFileSync(join(item, 'qa-report.json'), JSON.stringify({
    id: 'demo', video: 'out/video.mp4', videoSha256: sha(video), verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'contact sheet', blocking: true }], ...change,
  }));
  qa();
  const approve = (change = {}) => writeFileSync(join(item, 'approval.json'), JSON.stringify({
    id: 'demo', approvedBy: 'Tester', approvedAt: '2027-01-01T00:00:00Z', video: 'out/video.mp4',
    videoSha1: sha1(video), videoSha256: sha(video), platforms, publishPlanSha256: sha(planText), ...change,
  }));
  approve();
  return { root, env, item, approve, qa, packet: (network, check = clean) => publishPacket(root, 'demo', network, { env, check }), check: (extra) => extra };
}

test('every IDE adapter gets the publish-assist skill', () => {
  const root = temp();
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  assert.equal(run('init').status, 0);
  assert.equal(run('sync', '--all').status, 0);
  // Tools that read .agents/skills/ natively get the source; Claude Code gets a generated copy.
  const source = readFileSync(join(root, '.agents/skills/publish-assist/SKILL.md'), 'utf8');
  assert.match(source, /^---\nname: publish-assist\n/);
  const generated = readFileSync(join(root, '.claude/skills/publish-assist/SKILL.md'), 'utf8');
  assert.match(generated, /name: publish-assist/);
  assert.match(generated, /Never type passwords or 2FA codes/);
  assert.equal(run('sync', '--all', '--check').status, 0);
  assert.equal(TOOLS.length, 7);
  // The skill carries the rules the task asks for.
  for (const rule of [/CAPTCHA/, /muted and paused/, /AI-generated or synthetic/, /Never re-upload/, /one per hour/i, /verificar/, /short version/i, /publish-log/]) {
    assert.match(source, rule);
  }
});

test('the packet carries the AI label, hashtags, schedule and the hash-checked video', () => {
  const { packet } = setup();
  const yt = packet('youtube');
  assert.equal(yt.title, 'Rain on glass');
  assert.deepEqual(yt.hashtags, ['#rain', '#glass']);
  assert.equal(yt.video.sha256, sha('not a real video, just bytes'));
  assert.equal(yt.schedule, null);
  const text = formatPacket(yt);
  assert.match(text, /AI label \(always set it\): .*Altered content/);
  assert.match(text, /#rain #glass/);
  assert.match(text, /Visibility: private/);
  for (const network of ['youtube', 'tiktok', 'facebook', 'instagram']) {
    assert.match(formatPacket(packet(network)), /AI label \(always set it\): .*(AI|synthetic)/i, network);
  }
});

test('per-network notes: TikTok short version and daily limit, Facebook one Reel an hour', () => {
  const { packet } = setup();
  const tiktok = formatPacket(packet('tiktok'));
  assert.match(tiktok, /short version/i);
  assert.match(tiktok, /verificar/);
  assert.match(tiktok, /2027-01-31T18:00:00-03:00 \(2027-01-31T21:00:00\.000Z UTC\)/);
  assert.doesNotMatch(tiktok, /\b\d+ (videos|posts) (a|per) day/i);
  assert.match(formatPacket(packet('facebook')), /at most one per hour/);
  assert.doesNotMatch(formatPacket(packet('instagram')), /short version/i);
  assert.match(formatPacket(packet('youtube')), /content list/);
});

test('it refuses without a valid approval', () => {
  const { item, packet, env } = setup();
  rmSync(join(item, 'approval.json'));
  assert.throws(() => packet('youtube'), /approval\.json is missing/);
  // An approval without the hash of the video is not one "shortforge approve" wrote.
  writeFileSync(join(item, 'approval.json'), JSON.stringify({
    id: 'demo', approvedBy: 'x', approvedAt: '2027-01-01T00:00:00Z', video: 'out/video.mp4', videoSha256: sha('not a real video, just bytes'), platforms: ['youtube'],
  }));
  assert.throws(() => packet('youtube'), /approval\.json is not valid/);
  assert.ok(env);
});

test('it refuses on a hash mismatch, a changed plan, or a network the human did not approve', () => {
  const s = setup({ platforms: ['youtube'] });
  assert.doesNotThrow(() => s.packet('youtube'));
  assert.throws(() => s.packet('tiktok'), /does not include tiktok/);
  writeFileSync(join(s.item, 'out', 'video.mp4'), 'a different render');
  assert.throws(() => s.packet('youtube'), /hash mismatch/);
  writeFileSync(join(s.item, 'out', 'video.mp4'), 'not a real video, just bytes');
  assert.doesNotThrow(() => s.packet('youtube'));
  writeFileSync(join(s.item, 'publish-plan.json'), JSON.stringify({ ...PLAN, posts: [{ ...PLAN.posts[0], title: 'Changed after approval' }] }));
  assert.throws(() => s.packet('youtube'), /not the one the owner approved/);
  const other = setup();
  other.approve({ videoSha256: sha('some other file') });
  assert.throws(() => other.packet('youtube'), /hash mismatch/);
  const third = setup();
  third.approve({ videoSha1: '0'.repeat(40) });
  assert.throws(() => third.packet('youtube'), /hash mismatch/);
  assert.throws(() => publishPacket(other.root, 'demo', 'x', { env: other.env, check: clean }), /needs one of/);
});

test('it refuses without a blind QA that passed for this exact video', () => {
  const s = setup();
  assert.deepEqual(s.packet('youtube').qa, { verdict: 'pass', blind: null });
  assert.match(formatPacket(s.packet('youtube')), /QA and check: passed for this video.*blind review not declared/);
  rmSync(join(s.item, 'qa-report.json'));
  assert.throws(() => s.packet('youtube'), /no valid blind QA/);
  s.qa({ videoSha256: sha('an earlier render') });
  assert.throws(() => s.packet('youtube'), /another video than the approved one \(stale\)/);
  s.qa({ verdict: 'fail', checks: [{ question: 'Does it read?', answer: 'no', evidence: 'cropped', blocking: true, unit: 'render' }] });
  assert.throws(() => s.packet('youtube'), /did not pass/);
  s.qa({ checks: [{ question: 'Does it read?', answer: 'no', evidence: 'cropped', blocking: true, unit: 'render' }] });
  assert.throws(() => s.packet('youtube'), /did not pass/);
});

test('it runs "shortforge check" and refuses on the errors of this item only', () => {
  const s = setup();
  const seen = [];
  const check = (dir, options) => { seen.push(options.env); return { errors: ['work/other/state.json: bad', 'work/demo/state.json: step "x" has no evidence'] }; };
  assert.throws(() => s.packet('youtube', check), (error) => {
    assert.match(error.message, /"shortforge check" fails/);
    assert.match(error.message, /work\/demo\/state\.json: step "x"/);
    assert.doesNotMatch(error.message, /work\/other/);
    return true;
  });
  assert.equal(seen[0], s.env);
  assert.doesNotThrow(() => s.packet('youtube', () => ({ errors: ['work/other/state.json: bad'] })));
  // The real check, on bytes that are not a video, refuses too.
  assert.throws(() => publishPacket(s.root, 'demo', 'youtube', { env: s.env }), /"shortforge check" fails[\s\S]*video\.mp4/);
  assert.equal(typeof checkWork, 'function');
});

test('audit counts a confirmed browser-publish, so a published item is not "unlogged"', () => {
  const s = setup();
  writeFileSync(join(s.item, 'state.json'), JSON.stringify({ id: 'demo', step: 'published', owner: 'human', updatedAt: '2027-01-02T00:00:00Z' }));
  const findings = () => audit(s.root, { env: s.env }).findings.filter((f) => f.kind === 'unlogged-publication');
  assert.equal(findings().length, 1);
  logAssist(s.root, 'demo', 'youtube', { state: 'confirmed', url: 'https://studio.example.com/video/abc', env: s.env, check: clean });
  assert.equal(findings().length, 0);
});

test('the command refuses with exit 1: the real check rejects a fake video, and no approval', () => {
  const s = setup();
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--dir', s.root], { encoding: 'utf8', env: { ...process.env, ...s.env } });
  const noVideo = run('publish-plan', 'demo', '--assist', 'tiktok');
  assert.equal(noVideo.status, 1);
  assert.match(noVideo.stderr, /"shortforge check" fails/);
  assert.equal(run('publish-plan', 'demo').status, 1);
  rmSync(join(s.item, 'approval.json'));
  const refused = run('publish-plan', 'demo', '--assist', 'tiktok');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /no approval/);
});

test('publish-log appends the same JSON lines as every action, and only with a valid approval', () => {
  const s = setup();
  logAssist(s.root, 'demo', 'youtube', { state: 'confirmed', url: 'https://studio.example.com/video/abc?token=secret', env: s.env, check: clean, now: new Date('2027-01-02T00:00:00Z') });
  const line = JSON.parse(readFileSync(join(s.item, 'actions.log'), 'utf8').trim());
  assert.deepEqual([line.action, line.network, line.state, line.id, line.videoSha256], ['browser-publish', 'youtube', 'confirmed', 'demo', sha('not a real video, just bytes')]);
  assert.ok(!line.url.includes('secret'));
  assert.ok(existsSync(join(s.root, 'memory', 'actions.log')));
  assert.throws(() => logAssist(s.root, 'demo', 'youtube', { state: 'confirmed', env: s.env, check: clean }), /needs --url/);
  assert.throws(() => logAssist(s.root, 'demo', 'youtube', { state: 'done', env: s.env, check: clean }), /needs one of/);
  rmSync(join(s.item, 'approval.json'));
  assert.throws(() => logAssist(s.root, 'demo', 'youtube', { state: 'submitted', env: s.env, check: clean }), /approval/);
});
test('a missing publish plan tells the agent how to prepare it before fresh approval', () => {
  const s = setup();
  rmSync(join(s.item, 'publish-plan.json'));
  assert.throws(() => s.packet('tiktok'), /publish-plan.json is missing.*schemas\/publish-plan.schema.json.*approve again/);
});

test('the packet distinguishes reported blind reviews from non-blind ones', () => {
  const s = setup();
  for (const change of [
    { blind: false },
    { checks: [{ question: 'Review context', answer: 'yes', evidence: 'This review was not blind.' }] },
    { checks: [{ question: '¿Fue una revisión ciega?', answer: 'no', evidence: 'Leí el guion.', blocking: false, unit: 'script' }] },
  ]) {
    s.qa(change);
    const packet = s.packet('tiktok');
    assert.deepEqual(packet.qa, { verdict: 'pass', blind: false });
    assert.match(formatPacket(packet), /WARNING: review was not blind/);
    assert.doesNotMatch(formatPacket(packet), /Blind QA and check: passed/);
  }
  s.qa({ blind: true });
  assert.equal(s.packet('tiktok').qa.blind, true);
  assert.match(formatPacket(s.packet('tiktok')), /reported as blind/);
});

test('a question about color-blind viewers does not say the review was not blind', () => {
  const report = (question) => ({ blind: true, checks: [{ question, answer: 'no', evidence: 'sheet' }] });
  for (const question of [
    'Is the chart readable for color-blind viewers?', 'Would a colour blind viewer tell the lines apart?',
    'Is it safe for Color-Blind people?', '¿Se distingue para personas ciegas al color?',
  ]) assert.equal(reportedBlind(report(question)), true, question);
  for (const question of ['Was the review blind?', '¿La revisión fue ciega?', 'Was this blind, color-blind checks included?']) {
    assert.equal(reportedBlind(report(question)), false, question);
  }
});
