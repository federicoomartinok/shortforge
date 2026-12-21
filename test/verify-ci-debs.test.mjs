// CI caches the Ubuntu packages: only one the package index vouches for is kept.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/verify-ci-debs.sh', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'sf-debs-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('a cached package is kept only when its SHA-256 or SHA-512 is the listed one', { skip: process.platform === 'win32' && 'CI caches packages on Ubuntu only' }, () => {
  const hash = (algorithm, text) => `${algorithm.toUpperCase()}:${createHash(algorithm).update(text).digest('hex')}`;
  const line = (name, sum) => `'http://archive.ubuntu.com/ubuntu/pool/${name}' ${name} 4 ${sum}`;
  const files = ['good_1%3a2.0_amd64.deb', 'long_1_all.deb', 'changed_1_amd64.deb', 'unlisted_1_amd64.deb', 'weak_1_amd64.deb', 'bare_1_amd64.deb'];
  for (const name of files) writeFileSync(join(dir, name), 'good');
  const list = join(dir, 'expected');
  writeFileSync(list, [
    line(files[0], hash('sha256', 'good')),
    line(files[1], hash('sha512', 'good')),
    line(files[2], hash('sha256', 'evil')),
    line(files[4], hash('md5', 'good')),
    `'http://archive.ubuntu.com/ubuntu/pool/x' ${files[5]} 4`,
  ].join('\n'));
  const run = spawnSync('bash', [script, dir, list], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /2 verified, 4 dropped/);
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.deb')).sort(), [files[0], files[1]].sort());
});
