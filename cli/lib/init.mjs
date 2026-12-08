// Creates a ShortForge project. Existing files are never overwritten.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = fileURLToPath(new URL('../../', import.meta.url));
const COPIES = [
  ['AGENTS.md'], ['CLAUDE.md'], ['.agents/skills'], ['roles'], ['hooks'], ['schemas'],
  ['templates/channel', 'channel'],
  ['templates/memory', 'memory'],
  ['templates/shortforge.config.yaml', 'shortforge.config.yaml'],
  ['templates/gitignore', '.gitignore'],
];

export function init(target) {
  const created = [];
  const kept = [];
  const copy = (from, to) => {
    if (statSync(from).isDirectory()) {
      for (const name of readdirSync(from)) copy(join(from, name), join(to, name));
    } else if (existsSync(join(target, to))) {
      kept.push(to);
    } else {
      mkdirSync(dirname(join(target, to)), { recursive: true });
      copyFileSync(from, join(target, to));
      created.push(to);
    }
  };
  for (const [from, to = from] of COPIES) copy(join(pkg, from), to);
  const keep = join(target, 'work', '.gitkeep');
  if (!existsSync(keep)) {
    mkdirSync(dirname(keep), { recursive: true });
    writeFileSync(keep, '');
  }
  return { created, kept };
}
