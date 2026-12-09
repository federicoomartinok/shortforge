// One lock per computer user, because the tokens are per user: two projects must
// not refresh the same one, or rewrite the same files, at once.
import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export async function withLock(env, fn) {
  const home = resolve(env.SHORTFORGE_HOME || join(homedir(), '.shortforge'));
  const lock = join(home, 'connections.lock');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    closeSync(openSync(lock, 'wx'));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`another ShortForge command is using your connections: try again later (if none is running, delete ${lock})`);
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
}
