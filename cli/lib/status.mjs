import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function status(root) {
  const work = join(root, 'work');
  if (!existsSync(work)) return [];
  return readdirSync(work, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const dir = join(work, e.name);
    let state;
    try {
      state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    } catch {
      state = { step: '?', blocked: 'state.json missing or invalid' };
    }
    const artifacts = readdirSync(dir)
      .filter((f) => f.endsWith('.json') && f !== 'state.json')
      .map((f) => f.slice(0, -5));
    return { id: e.name, step: state.step, outcome: state.outcome ?? null, owner: state.owner ?? null, blocked: state.blocked ?? null, artifacts };
  });
}
