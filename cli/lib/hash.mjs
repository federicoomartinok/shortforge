import { createHash } from 'node:crypto';

export const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
