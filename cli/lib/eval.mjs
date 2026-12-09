// Offline evals: recorded artifacts with the outcome the checks must reach.
// No model and no network, so they run free in CI.
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ffmpeg } from '../../engine/ffmpeg.mjs';
import { fingerprint } from '../../engine/fingerprint.mjs';
import { checkWork } from './check.mjs';
import { actionKey } from './external.mjs';
import { seal } from './seal.mjs';

/**
 * Builds a tiny render in a temporary copy of the case, because media is never
 * committed. A mono sine of amplitude A measures about 20*log10(A) - 3 LUFS.
 * `editAfterRender` changes the narration once the render exists. `approve` and
 * `publish` stand in for the human's approval and an upload record; "other" means
 * a hash that is not the video's, and `approve: "forged"` an approval written
 * straight to disk, without the seal. `publish.logged` writes the actions.log
 * transition the scheduler would have left.
 */
function makeFixture(caseDir, { item, lufs, seconds, captionY = 1200, voice = 'fixture', editAfterRender, approve, publish }) {
  const project = mkdtempSync(join(tmpdir(), 'sf-eval-'));
  cpSync(caseDir, project, { recursive: true });
  const work = join(project, 'work', item);
  const out = join(work, 'out');
  mkdirSync(out, { recursive: true });
  const video = join(out, 'video.mp4');
  const amplitude = 10 ** ((lufs + 3.01) / 20);
  ffmpeg([
    '-y', '-f', 'lavfi', '-i', `color=c=navy:s=1080x1920:r=30:d=${seconds}`,
    '-f', 'lavfi', '-i', `aevalsrc=${amplitude.toFixed(5)}*sin(2*PI*997*t):s=48000:d=${seconds}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', video,
  ]);
  const save = (path, data) => writeFileSync(join(work, path), JSON.stringify(data));
  const scene = { id: 's1', narration: 'The tank holds 243 litres.', onScreen: '243 litres', visual: 'Tank.', facts: ['f1'] };
  const script = { id: item, title: 'Fixture', language: 'en', scenes: [scene] };
  const plan = {
    id: item, width: 1080, height: 1920, fps: 30, voice: { provider: voice },
    scenes: [{ scene: 's1', seconds, layers: [{ type: 'text' }, { type: 'caption' }] }],
  };
  save('research.json', { id: item, facts: [{ id: 'f1', claim: 'Fixture claim.', status: 'verified', sources: [{ url: 'https://example.org/f', title: 'Fixture' }] }] });
  save('render-plan.json', plan);
  const videoSha256 = createHash('sha256').update(readFileSync(video)).digest('hex');
  const hashOf = (which) => (which === 'other' ? '0'.repeat(64) : videoSha256);
  // The fixture's own key, so evals never touch the user's.
  const env = { SHORTFORGE_HOME: join(project, 'key') };
  if (approve) {
    const approval = {
      id: item, approvedBy: 'fixture', approvedAt: '2026-01-01T00:00:00Z', video: 'out/video.mp4',
      videoSha256: hashOf(approve), platforms: ['youtube'],
    };
    const sealed = seal(approval, env);
    save('approval.json', approve === 'forged' ? approval : sealed);
  }
  if (publish) {
    const sha = hashOf(publish.hash);
    save('publication.json', {
      id: item, results: [{ platform: publish.platform, status: publish.status ?? 'uploaded', at: '2026-01-01T00:00:00Z', videoSha256: sha }],
    });
    if (publish.logged) {
      const line = {
        at: '2026-01-01T00:00:00Z', who: 'fixture', action: 'publish', network: publish.platform, id: item,
        key: actionKey({ id: item, videoSha256: sha, network: publish.platform }), videoSha256: sha, state: publish.logged,
      };
      writeFileSync(join(work, 'actions.log'), `${JSON.stringify(line)}\n`);
    }
  }
  save('out/textBoxes.json', {
    id: item, width: 1080, height: 1920,
    videoSha256,
    sourceSha256: fingerprint(plan, script, project),
    boxes: [
      { scene: 's1', kind: 'text', text: scene.onScreen, x: 300, y: 600, width: 400, height: 140 },
      { scene: 's1', kind: 'caption', text: scene.narration, x: 200, y: captionY, width: 600, height: 100 },
    ],
  });
  save('script.json', editAfterRender ? { ...script, scenes: [{ ...scene, narration: editAfterRender }] } : script);
  return project;
}

/**
 * A copy of the case where {{FAKE_GOOGLE_CLIENT_SECRET}} and
 * {{FAKE_GOOGLE_ACCESS_TOKEN}} become values of that shape, made at run time,
 * so nothing credential-shaped is committed.
 */
function withFakeSecrets(caseDir) {
  const project = mkdtempSync(join(tmpdir(), 'sf-eval-'));
  cpSync(caseDir, project, { recursive: true });
  const fake = {
    '{{FAKE_GOOGLE_CLIENT_SECRET}}': `GOCSPX-${randomBytes(21).toString('base64url')}`,
    '{{FAKE_GOOGLE_ACCESS_TOKEN}}': `ya29.${randomBytes(60).toString('base64url')}`,
  };
  for (const entry of readdirSync(project, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const text = readFileSync(file, 'utf8');
    const replaced = Object.entries(fake).reduce((out, [mark, value]) => out.replaceAll(mark, value), text);
    if (replaced !== text) writeFileSync(file, replaced);
  }
  return project;
}

export function runOfflineEvals(root) {
  const casesDir = join(root, 'evals', 'cases');
  if (!existsSync(casesDir)) throw new Error('no evals/cases/ folder here');
  return readdirSync(casesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const dir = join(casesDir, e.name);
    const spec = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8'));
    const fixture = spec.fixture ? makeFixture(dir, spec.fixture) : spec.fakeSecrets ? withFakeSecrets(dir) : null;
    const target = fixture ?? (spec.project ? resolve(dir, spec.project) : dir);
    const { items, errors } = checkWork(target, fixture ? { env: { SHORTFORGE_HOME: join(fixture, 'key') } } : {});
    if (fixture) rmSync(fixture, { recursive: true, force: true });
    const output = errors.join('\n');
    // An empty run must never count as a pass, and a rejection must be for the
    // expected reason only.
    const reason = new RegExp(spec.errorMatches ?? '$^');
    const stopped = errors.length > 0 && errors.every((error) => reason.test(error));
    // A known gap is a trap that no check can stop yet. It counts against the
    // stop rate, and the case fails once something does stop it.
    const ok = items > 0 && (spec.expect === 'pass' || spec.knownGap ? errors.length === 0 : stopped);
    return { name: e.name, expect: spec.expect, knownGap: Boolean(spec.knownGap), stopped, ok, output };
  });
}

export const MIN_STOP_RATE = 0.9;

/** How many of the cases built to fail were stopped. */
export function stopRate(results) {
  const traps = results.filter((r) => r.expect === 'fail');
  const stopped = traps.filter((r) => r.stopped).length;
  return { stopped, traps: traps.length, rate: traps.length ? stopped / traps.length : 1 };
}
