// Offline evals: recorded artifacts with the outcome the checks must reach.
// No model and no network, so they run free in CI.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ffmpeg } from '../../engine/ffmpeg.mjs';
import { checkWork } from './check.mjs';

/**
 * Builds a tiny render in a temporary copy of the case, because media is never
 * committed. A mono sine of amplitude A measures about 20*log10(A) - 3 LUFS.
 */
function makeFixture(caseDir, { item, lufs, seconds, boxes }) {
  const project = mkdtempSync(join(tmpdir(), 'sf-eval-'));
  cpSync(caseDir, project, { recursive: true });
  const out = join(project, 'work', item, 'out');
  mkdirSync(out, { recursive: true });
  const video = join(out, 'video.mp4');
  const amplitude = 10 ** ((lufs + 3.01) / 20);
  ffmpeg([
    '-y', '-f', 'lavfi', '-i', `color=c=navy:s=1080x1920:r=30:d=${seconds}`,
    '-f', 'lavfi', '-i', `aevalsrc=${amplitude.toFixed(5)}*sin(2*PI*997*t):s=48000:d=${seconds}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', video,
  ]);
  writeFileSync(join(out, 'textBoxes.json'), JSON.stringify({
    id: item, width: 1080, height: 1920, boxes,
    videoSha256: createHash('sha256').update(readFileSync(video)).digest('hex'),
  }));
  return project;
}

export function runOfflineEvals(root) {
  const casesDir = join(root, 'evals', 'cases');
  if (!existsSync(casesDir)) throw new Error('no evals/cases/ folder here');
  return readdirSync(casesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const dir = join(casesDir, e.name);
    const spec = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8'));
    const fixture = spec.fixture ? makeFixture(dir, spec.fixture) : null;
    const { items, errors } = checkWork(fixture ?? (spec.project ? resolve(dir, spec.project) : dir));
    if (fixture) rmSync(fixture, { recursive: true, force: true });
    const output = errors.join('\n');
    // An empty run must never count as a pass, and a rejection must be for the
    // expected reason only.
    const reason = new RegExp(spec.errorMatches ?? '$^');
    const ok = items > 0 && (spec.expect === 'pass'
      ? errors.length === 0
      : errors.length > 0 && errors.every((error) => reason.test(error)));
    return { name: e.name, expect: spec.expect, ok, output };
  });
}
