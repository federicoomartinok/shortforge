import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWork } from '../cli/lib/check.mjs';
import { judgeLessons, runToolEval } from '../cli/lib/eval-tool.mjs';
import { importMetrics, learn, report } from '../cli/lib/metrics.mjs';
import { metricsProvider } from '../providers/metrics/index.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const demo = join(repo, 'examples/demo-channel');
const fixture = (name) => JSON.parse(readFileSync(join(repo, 'test/fixtures/youtube', name), 'utf8'));

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'sf-metrics-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const id of ['venus-day', 'glass-rain']) {
    mkdirSync(join(root, 'work', id), { recursive: true });
    for (const file of ['idea.json', 'state.json']) cpSync(join(demo, 'work', id, file), join(root, 'work', id, file));
  }
  return root;
}
const metricsOf = (root, id) => JSON.parse(readFileSync(join(root, 'work', id, 'metrics.json'), 'utf8'));
const file = (root, name, text) => {
  writeFileSync(join(root, name), text);
  return join(root, name);
};
const exported = (name) => join(demo, 'exports', name);

test('demo exports: import, weekly report and lessons, end to end', async (t) => {
  const root = project(t);
  const first = await importMetrics(root, { path: exported('youtube-studio.csv'), platform: 'youtube', takenAt: '2026-01-20' });
  assert.deepEqual(first.unmatched, []);
  await importMetrics(root, { path: exported('youtube-studio-next-week.csv'), platform: 'youtube', takenAt: '2026-01-27' });
  await importMetrics(root, { path: exported('tiktok.json') });
  // Importing the same export again replaces the snapshot.
  await importMetrics(root, { path: exported('tiktok.json') });
  assert.equal(metricsOf(root, 'glass-rain').snapshots.length, 3);
  assert.deepEqual(metricsOf(root, 'venus-day').snapshots[1], {
    platform: 'youtube', takenAt: '2026-01-27T00:00:00Z', views: 2610, likes: 151, comments: 14, shares: 26,
    averageViewSeconds: 19, retention: 0.768,
  });

  writeFileSync(join(root, 'work/venus-day/insights.json'), JSON.stringify({
    id: 'venus-day', assessedAt: '2026-01-27T00:00:00Z', verdict: 'inconclusive', evidence: 'Retention 76.8 %.',
    lessons: ['Open on the paradox.\n## Not a heading [[elsewhere]]'],
  }));
  assert.equal(learn(root, 'venus-day').length, 1);
  assert.equal(learn(root, 'venus-day').length, 0, 'no duplicates');
  const lessons = readFileSync(join(root, 'memory/lessons.md'), 'utf8');
  assert.match(lessons, /^- 2026-01-27: Open on the paradox\. ## Not a heading elsewhere Evidence: .* Review by: 2026-04-27\. Item: \[\[venus-day\]\]$/m);
  assert.doesNotMatch(lessons, /^## |\[\[elsewhere/m);
  // A lesson saved before review dates existed is not added again.
  writeFileSync(join(root, 'memory/lessons.md'), lessons.replace(/ Review by: [\d-]+\./, ''));
  assert.equal(learn(root, 'venus-day').length, 0, 'no duplicate of an older line');
  writeFileSync(join(root, 'memory/lessons.md'), lessons);
  // A leap second is a valid timestamp; the review date comes from the date part.
  writeFileSync(join(root, 'work/venus-day/insights.json'), JSON.stringify({
    id: 'venus-day', assessedAt: '2026-12-31T23:59:60Z', verdict: 'inconclusive', evidence: 'Retention 76.8 %.', lessons: ['Keep it short.'],
  }));
  assert.match(learn(root, 'venus-day')[0], /Review by: 2027-03-31\./);

  const { path } = report(root, { until: '2026-01-27' });
  const text = readFileSync(path, 'utf8');
  assert.match(text, /\| venus-day \| youtube \| 2026-01-27 \| 2610 \| 770 \| above \| 76\.8 % \| above \| 19 \|/);
  assert.match(text, /\| glass-rain \| tiktok \| 2026-01-27 \| 920 \| n\/a \| n\/a \| n\/a \| n\/a \| n\/a \|/);
  assert.match(text, /Hypothesis: Opening on the paradox[\s\S]*verdict: \*\*inconclusive\*\*/);
  assert.match(text, /not assessed yet/);
  assert.deepEqual(checkWork(root).errors, []);
});

test('a missing figure stops the import, or stays missing; nothing is half written', async (t) => {
  const root = project(t);
  const head = 'work id,platform,taken at,views,likes\n';
  const bad = file(root, 'bad.csv', `${head}venus-day,youtube,2026-01-20,10,\nglass-rain,youtube,2026-01-20,,4\n`);
  await assert.rejects(importMetrics(root, { path: bad }), /row 2: no views/);
  assert.ok(!existsSync(join(root, 'work/venus-day/metrics.json')));

  await importMetrics(root, { path: file(root, 'ok.csv', `${head}venus-day,youtube,2026-01-20,10,\n`) });
  assert.deepEqual(metricsOf(root, 'venus-day').snapshots, [{ platform: 'youtube', takenAt: '2026-01-20T00:00:00Z', views: 10 }]);

  const one = (text) => importMetrics(root, { path: file(root, 'x.csv', text), platform: 'youtube', takenAt: '2026-01-20' });
  await assert.rejects(one('work id,views\nvenus-day,1.2K\n'), /not a whole number/);
  await assert.rejects(importMetrics(root, { path: file(root, 'x.csv', 'work id,views\nvenus-day,3\n'), platform: 'youtube' }), /no date/);
  await assert.rejects(importMetrics(root, { path: file(root, 'x.csv', 'work id,views\nvenus-day,3\n'), takenAt: '2026-01-20' }), /no platform/);
});

test('rows that match no item are reported, never guessed or written outside work/', async (t) => {
  const root = project(t);
  const rows = JSON.stringify([{ 'work id': '../..', title: 'A', views: 1 }, { title: 'Unknown', views: 1 }]);
  const result = await importMetrics(root, { path: file(root, 'x.json', rows), platform: 'youtube', takenAt: '2026-01-20' });
  assert.equal(result.unmatched.length, 2);
  assert.deepEqual(result.imported, []);
  await assert.rejects(importMetrics(root, { path: join(root, 'x.json'), platform: 'youtube', takenAt: '2026-01-20', id: 'venus-day' }), /a row says work id/);
});

test('youtube-analytics: GET only, read from a synthetic response, token never echoed', async () => {
  const calls = [];
  const answer = (status, body) => (url, init) => {
    calls.push({ url, init });
    return Promise.resolve({ ok: status === 200, status, json: async () => body });
  };
  const provider = metricsProvider('youtube-analytics');
  const options = { videoId: 'abc123', since: '2026-01-01', until: '2026-01-27', takenAt: '2026-01-27T00:00:00Z', env: { SHORTFORGE_YOUTUBE_TOKEN: 'not-a-real-token' } };
  const [record] = await provider.fetch({ ...options, fetchImpl: answer(200, fixture('analytics-report.json')) });
  assert.equal(record.views, 2610);
  assert.equal(record.retention, 0.768);
  assert.equal(record.averageViewSeconds, 19);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.redirect, 'error');
  assert.match(calls[0].url, /^https:\/\/youtubeanalytics\.googleapis\.com\/v2\/reports\?/);
  assert.doesNotMatch(calls[0].url, /not-a-real-token/);

  const denied = provider.fetch({ ...options, fetchImpl: answer(403, { error: { message: 'not-a-real-token', errors: [{ reason: 'forbidden' }] } }) });
  await assert.rejects(denied, (error) => /403 \(forbidden\)/.test(error.message) && !error.message.includes('not-a-real-token'));
  await assert.rejects(provider.fetch({ ...options, fetchImpl: answer(200, { columnHeaders: [] }) }), /no data/);
  await assert.rejects(provider.fetch({ ...options, env: {} }), /SHORTFORGE_YOUTUBE_TOKEN/);
});

test('providers can only read: one network helper, GET, two hosts', async () => {
  const dir = join(repo, 'providers');
  // social/ is the one place that writes, behind the policy: see schedule.test.mjs.
  const sources = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.mjs') && !/^(tts|social)/.test(f));
  for (const name of sources) {
    const text = readFileSync(join(dir, name), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(text, /social\//, name);
    assert.doesNotMatch(text, /['"](POST|PUT|PATCH|DELETE)['"]|node:(https?|net|child_process)|youtube\.force-ssl/, name);
    if (name !== 'read-only-http.mjs') assert.doesNotMatch(text, /\bfetch\(\s*['"`h]|fetchImpl\(/, name);
  }
  const { getJson } = await import('../providers/read-only-http.mjs');
  await assert.rejects(getJson('https://example.org/x', {}, { fetchImpl: () => assert.fail('called') }), /refusing/);
  await assert.rejects(getJson('http://youtube.googleapis.com/x', {}, { fetchImpl: () => assert.fail('called') }), /refusing/);
});

test('stubs say so', async () => {
  for (const name of ['tiktok', 'meta']) await assert.rejects(metricsProvider(name).fetch({}), /is a stub/);
  assert.throws(() => metricsProvider('nope'), /unknown metrics provider/);
});

// The eval itself needs a model: shortforge eval --tool claude --scenario lessons.
// Here a stand-in checks that the eval sets the lesson up and judges the result.
test('lessons eval: the lesson reaches the project and an idea that ignores it fails', async () => {
  assert.match(readFileSync(join(repo, '.agents/skills/research/SKILL.md'), 'utf8'), /`memory\/lessons\.md`/);
  const idea = (targetSeconds) => (name, args, { cwd, input }) => {
    assert.doesNotMatch(input, /lesson|memory/);
    assert.match(readFileSync(join(cwd, 'memory/lessons.md'), 'utf8'), /targetSeconds 33/);
    writeFileSync(join(cwd, 'work/next-idea/idea.json'), JSON.stringify({ id: 'next-idea', title: 't', brief: 'b', language: 'en', targetSeconds, platforms: ['youtube'] }));
    return { status: 0 };
  };
  const followed = await runToolEval('claude', { scenario: 'lessons', run: idea(33) });
  assert.deepEqual(followed.properties.filter((p) => !p.ok), []);
  const ignored = await runToolEval('claude', { scenario: 'lessons', run: idea(30) });
  assert.equal(ignored.properties[1].ok, false);
  assert.equal(judgeLessons(tmpdir()).properties[0].ok, false);
});

test('"new views" ignores an old snapshot, and lessons keep no links', async (t) => {
  const root = project(t);
  const rows = JSON.stringify([
    { 'work id': 'venus-day', 'taken at': '2026-01-01', views: 5 },
    { 'work id': 'venus-day', 'taken at': '2026-06-01', views: 900 },
  ]);
  await importMetrics(root, { path: file(root, 'x.json', rows), platform: 'youtube' });
  assert.match(readFileSync(report(root, { until: '2026-06-01' }).path, 'utf8'), /\| 900 \| n\/a \|/);
  writeFileSync(join(root, 'work/venus-day/insights.json'), JSON.stringify({
    id: 'venus-day', assessedAt: '2026-06-01T00:00:00Z', verdict: 'inconclusive', evidence: '<img> www.example.org',
    lessons: ['Read [this](https://example.org/x) first'],
  }));
  const [entry] = learn(root, 'venus-day');
  assert.doesNotMatch(entry, /https?:|www\.|<|\[this/);
  assert.match(entry, /Item: \[\[venus-day\]\]$/);
});
