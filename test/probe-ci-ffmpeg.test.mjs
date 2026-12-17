import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

test('la sonda prueba el fallo de dpkg --configure -a y que quede registrado', { skip: process.platform === 'win32' && 'la sonda usa GNU timeout y stubs de bash' }, () => {
  const result = spawnSync('bash', ['scripts/probe-ci-ffmpeg.sh'], { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^faildpkg status=0 calls=UCUI$/m);
  assert.match(result.stdout, /^fail status=100 calls=UCU$/m);
});
