// An approval carries a seal only "shortforge approve" writes, made with a key
// kept outside the project. A file written by hand, or by an agent's editor, has
// no valid seal. This is not proof against a program running as the same user
// that goes looking for the key: see docs/support.md.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FIELDS = ['id', 'approvedBy', 'approvedAt', 'video', 'videoSha256', 'platforms', 'notes'];

export const keyFile = (env = process.env) => join(env.SHORTFORGE_HOME || join(homedir(), '.shortforge'), 'approval.key');

export function ensureKey(env = process.env) {
  const file = keyFile(env);
  if (!existsSync(file)) {
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  }
  return readFileSync(file, 'utf8').trim();
}

// The plan's hash is added only when present, so earlier approvals stay valid,
// and removing it from a sealed approval breaks the seal.
const mac = (approval, key) => createHmac('sha256', key)
  .update(JSON.stringify([
    ...FIELDS.map((field) => approval[field] ?? null),
    ...(approval.publishPlanSha256 === undefined ? [] : [approval.publishPlanSha256]),
  ]))
  .digest('hex');

export const seal = (approval, env = process.env) => ({ ...approval, seal: mac(approval, ensureKey(env)) });

/** Why the seal cannot be trusted, or null when it can. */
export function sealProblem(approval, env = process.env) {
  const file = keyFile(env);
  if (!existsSync(file)) return 'cannot be verified: this machine has no approval key (only "shortforge approve" creates one)';
  const expected = Buffer.from(mac(approval, readFileSync(file, 'utf8').trim()));
  const found = Buffer.from(approval.seal ?? '');
  if (found.length !== expected.length || !timingSafeEqual(found, expected)) {
    return 'was not written by "shortforge approve", or was changed afterwards';
  }
  return null;
}
