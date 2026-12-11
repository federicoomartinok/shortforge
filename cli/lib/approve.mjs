// The only writer of approval.json. The owner says OK (in the chat or at the
// terminal) and whoever is working for them runs this: it records who approved
// and the hashes of the exact video that was approved. Nothing else.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkWork } from './check.mjs';
import { sha1, sha256 } from './hash.mjs';
import { workItem } from './render.mjs';
import { loadValidators } from './schemas.mjs';

export const ALL_PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook'];

export function approve(projectDir, id, { platforms, by } = {}) {
  const dir = workItem(projectDir, id);
  const video = join(dir, 'out', 'video.mp4');
  if (!existsSync(video)) throw new Error(`work/${id}/out/video.mp4 is missing: run "shortforge render ${id}" first`);
  if (!by) throw new Error('approve needs --by <name of the person who said OK>');
  const bytes = readFileSync(video);
  const approval = {
    id, approvedBy: by, approvedAt: new Date().toISOString(), video: 'out/video.mp4',
    videoSha1: sha1(bytes), videoSha256: sha256(bytes),
    platforms: platforms?.length ? platforms : ALL_PLATFORMS,
  };
  // The publish plan (titles, texts, release time) is approved with the video.
  const plan = join(dir, 'publish-plan.json');
  if (existsSync(plan)) approval.publishPlanSha256 = sha256(readFileSync(plan));
  if (!loadValidators().approval(approval)) throw new Error('invalid platform: use youtube, tiktok, instagram or facebook');

  const file = join(dir, 'approval.json');
  const previous = existsSync(file) ? readFileSync(file) : null;
  writeFileSync(file, `${JSON.stringify(approval, null, 2)}\n`);
  const errors = checkWork(projectDir).errors.filter((error) => error.startsWith(`work/${id}/`));
  if (errors.length) {
    if (previous) writeFileSync(file, previous);
    else rmSync(file);
    throw new Error(`not approved, fix these first:\n${errors.join('\n')}`);
  }
  return file;
}
