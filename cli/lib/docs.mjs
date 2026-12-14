// A project does not get ShortForge's docs/ folder, so what it shows points to
// the one in the folder ShortForge is installed in.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const INSTALLATION = join(fileURLToPath(new URL('../..', import.meta.url)), '.');
export const doc = (name) => join(INSTALLATION, 'docs', name);
