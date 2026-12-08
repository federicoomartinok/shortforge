// Points git at the versioned hooks folder. Safe to run repeatedly.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(join(root, '.git'))) {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root });
  console.log('git hooks enabled (.githooks)');
}
