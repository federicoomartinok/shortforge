// A local count of the API quota a connector spends, per day and per bucket, so
// a run stops at a cap with a clear error instead of being refused halfway.
// Kept outside the project, next to the connections. It only counts what this
// computer sent: other programs using the same Google Cloud project are not seen.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** Refused before anything was sent: nothing can be on the network. */
export class QuotaError extends Error {
  constructor(message) {
    super(message);
    this.notSent = true;
  }
}

/**
 * buckets: { name: { cap, label, hint } }. timeZone: where the network's day
 * starts. spend({ bucket: units }, what) records the spending, or throws
 * QuotaError when a cap would be passed. Spent before the call: a refused or
 * failed request is charged too.
 */
export function quotaMeter({ env = process.env, network, buckets, timeZone = 'UTC', now = () => new Date() }) {
  const home = resolve(env.SHORTFORGE_HOME || join(homedir(), '.shortforge'));
  const file = join(home, `quota-${network}.json`);
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now());
  const read = () => {
    if (!existsSync(file)) return { day: today(), used: {} };
    let data;
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      data = null;
    }
    // An unreadable count is not "nothing used": stop, and say how to recover.
    if (!data || typeof data.day !== 'string' || typeof data.used !== 'object' || data.used === null) {
      throw new QuotaError(`cannot read ${file}: if no other run is going on, delete it (today's ${network} quota then counts from 0)`);
    }
    return data.day === today() ? data : { day: today(), used: {} };
  };
  return {
    file,
    used: () => read().used,
    day: () => read().day,
    spend(cost, what) {
      const data = read();
      for (const [bucket, units] of Object.entries(cost)) {
        const { cap, label, hint } = buckets[bucket];
        const used = data.used[bucket] ?? 0;
        if (used + units > cap) {
          throw new QuotaError(`${network} quota cap reached: ${what} needs ${units} ${label}, and ${used} of ${cap} are used today (${data.day}). ${hint}`);
        }
      }
      for (const [bucket, units] of Object.entries(cost)) data.used[bucket] = (data.used[bucket] ?? 0) + units;
      if (!existsSync(home)) mkdirSync(home, { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      writeFileSync(temp, JSON.stringify(data));
      renameSync(temp, file);
    },
  };
}

/** A whole number from the environment, or the default. */
export function capFrom(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a whole number of units, not "${String(raw).slice(0, 20)}"`);
  return value;
}
