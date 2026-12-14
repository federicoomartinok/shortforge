// What a new user meets: hooks that may not run yet, a Windows that blocks
// scripts, instructions that name files, and a typo after approving a video.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve } from '../cli/lib/approve.mjs';
import { checkWork } from '../cli/lib/check.mjs';
import { doctor, installed } from '../cli/lib/doctor.mjs';
import { init } from '../cli/lib/init.mjs';
import { renderItem } from '../cli/lib/render.mjs';
import { sync, TOOLS } from '../cli/lib/sync.mjs';
import { loadProvider, PROVIDERS } from '../providers/tts/index.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = (...path) => readFileSync(join(repo, ...path), 'utf8').replace(/\r\n/g, '\n');
const temps = [];
const temp = () => temps[temps.push(mkdtempSync(join(tmpdir(), 'sf-first-'))) - 1];
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

test('doctor does not vouch for Codex hooks it cannot check', () => {
  const project = temp();
  init(project);
  sync(project, ['codex']);
  const results = doctor(project);
  const codex = results.find((r) => r.name === 'codex hooks');
  assert.equal(codex?.level, 'warn');
  assert.match(codex.detail, /not checked[\s\S]*\/hooks/);
  assert.match(results.find((r) => r.name === 'hooks').detail, /run directly/);
  assert.equal(installed(results.filter((r) => r.name !== 'ffmpeg')), true);

  const without = temp();
  init(without);
  sync(without, ['claude']);
  assert.equal(doctor(without).some((r) => r.name === 'codex hooks'), false);
});

test('the README and the guide say how to approve the hooks in Codex', () => {
  for (const file of [['README.md'], ['README.es.md'], ['docs', 'getting-started.md']]) {
    assert.match(read(...file), /Codex[\s\S]{0,300}`\/hooks`/, file.join('/'));
  }
});

test('on a locked-down PowerShell the guide offers the .cmd files first', () => {
  const guide = read('docs', 'getting-started.md');
  const cmd = guide.indexOf('npm.cmd ci');
  const policy = guide.indexOf('Set-ExecutionPolicy -Scope CurrentUser RemoteSigned');
  assert.ok(cmd > 0 && policy > cmd, 'npm.cmd first, then the policy');
  assert.match(guide, /shortforge\.cmd/);
});

// Folders of the ShortForge repository that "init" does not copy.
const ELSEWHERE = /(?<![\w/.-])(?:docs|templates|assets|examples|evals|test|cli|providers|engine|scripts)\/[\w./-]*\w/g;
const ONLINE = /https:\/\/github\.com\/federicoomartinok\/shortforge\/blob\/main\/([\w./-]*\w)/g;

test('every file a new project names is in it, or has a link that opens', () => {
  const project = temp();
  init(project);
  sync(project, TOOLS);
  const missing = [];
  for (const entry of readdirSync(project, { recursive: true, withFileTypes: true })) {
    // The hooks are code, full of patterns that only look like paths.
    const file = join(entry.parentPath, entry.name);
    const name = relative(project, file).replaceAll('\\', '/');
    if (!entry.isFile() || name.startsWith('hooks/') || !/\.(?:md|yaml|json|toml|mjs|js)$/.test(name)) continue;
    const text = readFileSync(file, 'utf8');
    for (const [, path] of text.matchAll(ONLINE)) if (!existsSync(join(repo, path))) missing.push(`${name}: ${path} is not in the repository`);
    for (const [path] of text.matchAll(ELSEWHERE)) if (!existsSync(join(project, path))) missing.push(`${name}: ${path}`);
    for (const [, link] of text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)) {
      if (!existsSync(resolve(dirname(file), link))) missing.push(`${name}: link to ${link}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('what a new project prints names no file it does not have', async () => {
  const project = temp();
  init(project);
  const help = spawnSync(process.execPath, [join(repo, 'cli', 'index.mjs'), '--help'], { encoding: 'utf8' }).stdout;
  const voice = await loadProvider('mien', project).then(() => '', (error) => error.message);
  for (const text of [help, voice, ...doctor(project).map((r) => r.detail)]) assert.deepEqual(text.match(ELSEWHERE) ?? [], [], text);
});

test('a voice or recording that is not there leaves the approved video as it was', async () => {
  const project = temp();
  cpSync(join(repo, 'examples', 'demo-channel'), project, { recursive: true, filter: (path) => !/[\\/](out|qa-input)$/.test(path) });
  PROVIDERS.say = {
    async synthesize() {
      return { samples: Float32Array.from({ length: 24000 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 220 * i) / 24000)), sampleRate: 24000 };
    },
  };
  await renderItem(project, 'venus-day', { tts: 'say' });
  approve(project, 'venus-day', { by: 'test', platforms: ['youtube'] });
  mkdirSync(join(project, 'a-folder'));
  writeFileSync(join(project, 'take.wav'), 'x');
  for (const [options, message] of [
    [{ tts: 'mien' }, /unknown voice "mien"/],
    [{ audio: join(project, 'nope.m4a') }, /no such audio file/],
    [{ audio: join(project, 'a-folder') }, /no such audio file/],
    [{ tts: 'say', audio: join(project, 'take.wav') }, /not both/],
  ]) {
    await assert.rejects(renderItem(project, 'venus-day', options), message);
    assert.equal(existsSync(join(project, '.render-pending')), false, JSON.stringify(options));
    assert.deepEqual(checkWork(project).errors, []);
  }
});
