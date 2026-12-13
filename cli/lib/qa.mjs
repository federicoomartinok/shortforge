// Prepares the only folder the blind reviewer may read.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probe } from '../../engine/ffmpeg.mjs';
import { fingerprint } from '../../engine/fingerprint.mjs';
import { selectProfile } from './platforms.mjs';
import { loadLoudness } from './source.mjs';
import { workItem } from './render.mjs';

export function prepareQa(projectDir, id) {
  const workDir = workItem(projectDir, id);
  const out = (name) => join(workDir, 'out', name);
  for (const name of ['video.mp4', 'sheet.jpg', 'cover.jpg']) {
    if (!existsSync(out(name))) throw new Error(`work/${id}/out/${name} is missing: run "shortforge render ${id}" first`);
  }
  // A blind review of an older script would pass for a review of this one.
  const read = (file) => (existsSync(join(workDir, file)) ? JSON.parse(readFileSync(join(workDir, file), 'utf8')) : null);
  const [boxes, plan, script] = ['out/textBoxes.json', 'render-plan.json', 'script.json'].map(read);
  if (boxes && plan && script && boxes.sourceSha256 !== fingerprint(plan, script, projectDir)) {
    throw new Error(`work/${id}/out/video.mp4 is out of date: the script, plan or images changed since this render. Run "shortforge render ${id}" first`);
  }
  const target = join(workDir, 'qa-input');
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target);
  copyFileSync(out('sheet.jpg'), join(target, 'sheet.jpg'));
  copyFileSync(out('cover.jpg'), join(target, 'cover.jpg'));

  // Technical facts only: no title, brief or script text.
  const ideaFile = join(workDir, 'idea.json');
  const idea = existsSync(ideaFile) ? JSON.parse(readFileSync(ideaFile, 'utf8')) : null;
  const { name, safeArea } = selectProfile(projectDir, idea);
  const info = probe(out('video.mp4'));
  writeFileSync(join(target, 'video.json'), `${JSON.stringify({
    id,
    video: 'out/video.mp4',
    videoSha256: createHash('sha256').update(readFileSync(out('video.mp4'))).digest('hex'),
    ...info,
    lufs: Number.isFinite(info.lufs) ? info.lufs : null,
    targetLufs: loadLoudness(projectDir),
    platform: name,
    safeArea,
  }, null, 2)}\n`);
  return target;
}
