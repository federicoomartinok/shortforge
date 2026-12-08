// Generates the files for every tool from a fresh `init` and compares them with
// the committed snapshot, so a change in generator output shows up in review.
//   node scripts/sync-snapshot.mjs           check
//   node scripts/sync-snapshot.mjs --update  rewrite the snapshot
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { init } from '../cli/lib/init.mjs';
import { sync, TOOLS } from '../cli/lib/sync.mjs';

const snapshot = fileURLToPath(new URL('../test/snapshots/sync/', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'sf-snapshot-'));
init(project);
const { written } = sync(project, TOOLS);
const generated = new Map(written.map((path) => [path, readFileSync(join(project, path), 'utf8').replace(/\r\n/g, '\n')]));
rmSync(project, { recursive: true, force: true });

if (process.argv.includes('--update')) {
  rmSync(snapshot, { recursive: true, force: true });
  for (const [path, text] of generated) {
    mkdirSync(dirname(join(snapshot, path)), { recursive: true });
    writeFileSync(join(snapshot, path), text);
  }
  console.log(`snapshot: ${generated.size} files written`);
} else {
  const committed = existsSync(snapshot)
    ? readdirSync(snapshot, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => relative(snapshot, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    : [];
  const differences = [...new Set([...committed, ...generated.keys()])].sort().filter((path) => {
    const file = join(snapshot, path);
    return !existsSync(file) || readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== generated.get(path);
  });
  for (const path of differences) console.log(`differs: ${path}`);
  console.log(`snapshot: ${generated.size} files, ${differences.length} difference(s)`);
  if (differences.length) {
    console.log('If the change is intended, run: npm run snapshot -- --update');
    process.exitCode = 1;
  }
}
