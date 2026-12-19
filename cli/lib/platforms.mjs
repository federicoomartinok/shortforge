// Platform profiles: the project's channel/platforms/ wins over the defaults.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaults = fileURLToPath(new URL('../../templates/channel/platforms/', import.meta.url));
export const FOR = { youtube: 'youtube-shorts', tiktok: 'tiktok', instagram: 'reels', facebook: 'reels' };

export function loadPlatform(projectDir, name) {
  const own = join(projectDir, 'channel', 'platforms', `${name}.json`);
  return JSON.parse(readFileSync(existsSync(own) ? own : join(defaults, `${name}.json`), 'utf8'));
}

/** The strictest combination of the idea's platforms ("common" without an idea). */
export function selectProfile(projectDir, idea) {
  const names = [...new Set((idea?.platforms ?? []).map((p) => FOR[p]))];
  const profiles = (names.length ? names : ['common']).map((n) => loadPlatform(projectDir, n));
  const margin = (key) => Math.max(...profiles.map((p) => p.safeArea[key]));
  return {
    name: profiles.map((p) => p.name).join('+'),
    safeArea: { top: margin('top'), right: margin('right'), bottom: margin('bottom'), left: margin('left') },
    seconds: {
      min: Math.max(...profiles.map((p) => p.seconds.min)),
      max: Math.min(...profiles.map((p) => p.seconds.max)),
    },
  };
}
