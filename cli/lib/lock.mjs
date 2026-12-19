// Two locks. The user lock lives in SHORTFORGE_HOME, because the tokens are per
// user: two projects must not refresh the same one at once. The project lock
// lives next to memory/actions.log, because the logs are per project: two runs
// on one project must see each other even with different SHORTFORGE_HOME folders.
import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

async function holding(dir, name, busy, fn, mode) {
  const lock = join(dir, name);
  mkdirSync(dir, { recursive: true, ...(mode && { mode }) });
  try {
    closeSync(openSync(lock, 'wx'));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`${busy}: try again later (if none is running, delete ${lock})`);
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

export function withLock(env, fn) {
  const home = resolve(env.SHORTFORGE_HOME || join(homedir(), '.shortforge'));
  return holding(home, 'connections.lock', 'another ShortForge command is using your connections', fn, 0o700);
}

/** The user lock, then the project lock: for commands that write the action logs. */
export function withProjectLock(root, env, fn) {
  return withLock(env, () => holding(join(root, 'memory'), 'actions.lock', 'another ShortForge command is publishing from this project', fn));
}
