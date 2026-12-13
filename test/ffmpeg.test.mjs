import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { binary, shortcomings, version } from '../engine/ffmpeg.mjs';
import { needsFfmpeg } from '../scripts/needs-ffmpeg.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sf-ffmpeg-'));
const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const fake = join(dir, name);
writeFileSync(fake, '');
chmodSync(fake, 0o755);

test('not found: the error says how to install it on each system', () => {
  for (const env of [{ PATH: '' }, { PATH: join(dir, 'empty') }, { SHORTFORGE_FFMPEG: join(dir, 'nope'), PATH: dir }]) {
    assert.throws(() => binary(env), (error) => {
      for (const hint of [/winget install Gyan\.FFmpeg/, /choco install ffmpeg/, /brew install ffmpeg/, /apt install ffmpeg/]) {
        assert.match(error.message, hint);
      }
      return true;
    });
  }
});

test('the variable wins over the PATH, and relative PATH entries are ignored', () => {
  assert.equal(binary({ PATH: `relative${delimiter}${dir}` }), fake);
  assert.equal(binary({ SHORTFORGE_FFMPEG: fake, PATH: '' }), fake);
  assert.throws(() => binary({ PATH: '.' }), /not found/);
});

test('render and doctor report a missing FFmpeg from the command line', () => {
  const cli = fileURLToPath(new URL('../cli/index.mjs', import.meta.url));
  const root = fileURLToPath(new URL('..', import.meta.url));
  const env = { ...process.env, SHORTFORGE_FFMPEG: join(dir, 'nope') };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, env, encoding: 'utf8' });
  const doctor = run('doctor');
  assert.equal(doctor.status, 0);
  assert.match(doctor.stdout, /warn ffmpeg: SHORTFORGE_FFMPEG/);
  const evals = run('eval', '--offline');
  assert.equal(evals.status, 1);
  assert.match(evals.stderr, /brew install ffmpeg/);
});

test('an installed FFmpeg is reported with its version', needsFfmpeg, () => {
  assert.match(version().version, /\d/);
  rmSync(dir, { recursive: true, force: true });
});

test('a quoted PATH entry is searched', { skip: process.platform !== 'win32' }, () => {
  const folder = mkdtempSync(join(tmpdir(), 'sf-quoted-'));
  writeFileSync(join(folder, name), '');
  assert.equal(binary({ PATH: `"${folder}"` }), join(folder, name));
});

test('a file that cannot run does not hide a working one', { skip: process.platform === 'win32' }, () => {
  const [first, second] = ['sf-noexec-', 'sf-exec-'].map((prefix) => mkdtempSync(join(tmpdir(), prefix)));
  writeFileSync(join(first, name), '', { mode: 0o644 });
  writeFileSync(join(second, name), '', { mode: 0o755 });
  assert.equal(binary({ PATH: `${first}${delimiter}${second}` }), join(second, name));
});

test('doctor requirements: version 6 or newer and libx264', () => {
  const x264 = ' V....D libx264  H.264';
  for (const found of ['6.0', '6.1.1-3ubuntu5', 'n7.0', '9.1-full_build', 'N-12345-gabc', '2026-01-05-git-abc']) {
    assert.deepEqual(shortcomings(found, x264), [], found);
  }
  assert.match(shortcomings('4.4.2', x264).join(), /too old/);
  assert.match(shortcomings('7.0', ' V....D mpeg4').join(), /libx264/);
});

test('a file without execute permission is named as such', { skip: process.platform === 'win32' }, () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sf-mode-')), name);
  writeFileSync(file, '', { mode: 0o644 });
  assert.throws(() => binary({ SHORTFORGE_FFMPEG: file }), /not executable/);
});
