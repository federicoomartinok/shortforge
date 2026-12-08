import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { binary, version } from '../engine/ffmpeg.mjs';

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

test('an installed FFmpeg is reported with its version', () => {
  assert.match(version().version, /\d/);
  rmSync(dir, { recursive: true, force: true });
});
