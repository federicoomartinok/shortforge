import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';

export const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The sha256 of a file, read in parts: a video can be too big to read whole. */
export function sha256File(file) {
  const hash = createHash('sha256');
  const part = Buffer.allocUnsafe(4 * 1024 * 1024);
  const open = openSync(file, 'r');
  try {
    for (let read; (read = readSync(open, part, 0, part.length, null)) > 0;) hash.update(part.subarray(0, read));
  } finally {
    closeSync(open);
  }
  return hash.digest('hex');
}
