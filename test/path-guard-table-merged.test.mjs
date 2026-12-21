// The path guard against the one on main after #13, with the secrets beside the
// project and inside reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check as protect } from '../hooks/protect-files.mjs';
import { check as merged } from './fixtures/merged-guards/protect-files.mjs';
import { compareRoot, corpus, guardProject, LOOKS, SWEEPS } from './fixtures/path-tables.mjs';

const { home, root, beside } = guardProject();

// Loosening is allowed only for the false positives the review of #14 named.
const NARROWED = [/^(?:shortforge|node (?:\S+\/)?index\.mjs)(?: --dir \S+)? approve \S+(?: --by \S+)?(?: --platforms \S+)?$/, /^cat <<EOF \| if true; then cat/, /\{ echo ls; \} \| bash/, /^sed 's\/(?:\{e\}|\[\/\])/, /awk 'BEGIN\{system\("date"\)\}'/, /\| (?:python probe\.py|node -e )/, /echo "ls build"/];

test('regression table: nothing main blocks today is allowed', async () => {
  const extra = [...SWEEPS, ...LOOKS, '{ echo ls; } | bash', "sed 's/{e}/x/g' README.md", 'echo work/a/out/video.mp4 | python probe.py'];
  const commands = [...new Set([...corpus(home), ...extra])];
  let count = 0;
  const loosened = [];
  const compare = (cwd, command) => {
    if (merged({ event: 'pre-shell', cwd, command }).decision !== 'block') return;
    count += 1;
    if (protect({ event: 'pre-shell', cwd, command }).decision !== 'block' && !NARROWED.some((fix) => fix.test(command))) loosened.push(command);
  };
  for (const row of await compareRoot(commands, 'merged', root)) {
    if (!row.old) continue;
    count += 1;
    if (!row.current && !NARROWED.some((fix) => fix.test(row.command))) loosened.push(row.command);
  }
  beside((project, base) => {
    for (const command of extra) for (const cwd of [project, base]) compare(cwd, command);
  });
  console.log(`path guard against main today: ${commands.length} commands, ${count} blocked there, ${loosened.length} loosened`);
  assert.deepEqual(loosened, []);
});
