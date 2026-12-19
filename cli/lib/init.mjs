// Creates a ShortForge project. Existing files are never overwritten.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = fileURLToPath(new URL('../../', import.meta.url));
const COPIES = [
  ['AGENTS.md'], ['CLAUDE.md'], ['OWNERS.md'], ['.agents/skills'], ['roles'], ['hooks'], ['schemas'],
  ['templates/channel', 'channel'],
  ['templates/publishing', 'publishing'],
  ['templates/scripts', 'scripts'],
  ['templates/shortforge.config.yaml', 'shortforge.config.yaml'],
  ['templates/gitignore', '.gitignore'],
];

// "plain" is a flat memory/ folder. "obsidian" adds wikilinked notes and a
// minimal vault config, so the project folder can be opened in Obsidian.
export const MEMORY = {
  plain: [['templates/memory', 'memory']],
  obsidian: [['templates/memory-vault', '.']],
};

export function init(target, { memory = 'plain' } = {}) {
  if (!Object.hasOwn(MEMORY, memory)) throw new Error(`unknown memory "${memory}" (known: ${Object.keys(MEMORY).join(', ')})`);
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
  for (const [from, to = from] of [...COPIES, ...MEMORY[memory]]) copy(join(pkg, from), to);
  for (const folder of ['work', 'recordings']) {
    const keep = join(target, folder, '.gitkeep');
    if (existsSync(keep)) continue;
    mkdirSync(dirname(keep), { recursive: true });
    writeFileSync(keep, '');
  }
  return { created, kept };
}
