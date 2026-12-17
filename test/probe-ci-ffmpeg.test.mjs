import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const timeoutCheck = spawnSync('timeout', ['--version'], { encoding: 'utf8' });
const hasGnuTimeout = timeoutCheck.status === 0 && /GNU coreutils/.test(timeoutCheck.stdout);
const skip = process.platform === 'win32'
  ? 'the probe needs bash and GNU timeout'
  : !hasGnuTimeout && 'the probe needs GNU timeout';

test('the probe covers a failing dpkg --configure -a and records it', { skip }, () => {
  const result = spawnSync('bash', ['scripts/probe-ci-ffmpeg.sh'], { cwd: root, encoding: 'utf8', timeout: 60000 });
  const output = `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(result.stdout, /^faildpkg status=0 calls=UCUI$/m, output);
  assert.match(result.stdout, /^fail status=100 calls=UCU$/m, output);
});
