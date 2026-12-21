// The path guard against the first guard it replaced: what that one blocked stays
// blocked, unless it is one of the false positives fixed on purpose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRoot, corpus, guardProject } from './fixtures/path-tables.mjs';

const { home, root } = guardProject();

const FIXED = [
  // 2026-12-11: the owner says OK in the chat and the orchestrator runs "shortforge approve"; the command is no longer refused. Writing approval.json by hand still is.
  { why: 'the approve command is allowed', test: (c) => /^(?:shortforge|node (?:\S+\/)?index\.mjs)(?: --dir \S+)? approve \S+(?: --by \S+)?(?: --platforms \S+)?$/.test(c) },
  // The name filter is read.
  { why: 'find with a name filter that matches nothing protected', test: (c) => /find \S+ -name "\*\.tmp" -delete/.test(c) },
  // Quoted text and comments are not commands.
  { why: 'text in a commit message or a comment', test: (c) => /^git commit -m /.test(c) },
  // Copying a protected file to another name only reads it.
  { why: 'a copy out of a protected file', test: (c) => /^(?:cp|copy)\b.*work\/c\/approval\.json build\/copy$/.test(c) },
  // Relative writes are judged by where they land, not by the folder they start in.
  { why: 'a write that lands outside the output folder', test: (c) => /^cd work\/a\/out && .*\.\.\/\.\.\/\.\.\/build/.test(c) },
];

test('regression table: nothing main blocked is allowed now', async () => {
  const commands = corpus(home);
  const rows = await compareRoot(commands, 'original', root);
  const old = rows.filter((row) => row.old);
  const passing = old.filter((row) => !row.current).map((row) => row.command);
  const added = rows.filter((row) => !row.old && row.current);
  const loosened = passing.filter((command) => !FIXED.some((fix) => fix.test(command)));
  console.log(`path guard regression table: ${commands.length} commands, ${old.length} blocked before, ${loosened.length} loosened, ${passing.length - loosened.length} allowed as documented false-positive fixes, ${added.length} newly blocked`);
  if (process.env.SHOW) for (const row of added) console.log(`NEW ${row.command}`);
  assert.deepEqual(loosened, []);
  assert.ok(commands.length > 2500 && old.length > 800);
});
