// Prepares the only folder the blind reviewer may read.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probe } from './engine.mjs';
import { selectProfile } from './platforms.mjs';
import { loadValidators } from './schemas.mjs';
import { sourceHash, sourcesOf } from './shorts-engine.mjs';
import { loadLoudness } from './source.mjs';
import { workItem } from './render.mjs';

// Whether a qa-report backs this exact video: null when it does, otherwise
// 'missing' (none, invalid or of another item), 'stale' (of another render) or
// 'failed'. "approve", "publish-plan" and "schedule run" all ask here.
export function blindQaProblem(report, id, videoSha256) {
  if (!report || !loadValidators()['qa-report'](report) || report.id !== id) return 'missing';
  if (report.videoSha256 !== videoSha256) return 'stale';
  if (report.verdict !== 'pass' || report.checks.some((c) => c.blocking && c.answer === 'no')) return 'failed';
  return null;
}

// A question about the review itself, not about color-blind viewers.
const BLIND = /(?<!colou?r[\s-])\b(?:blind|cieg[ao]s?)\b(?!\s+(?:al|a los?)\s+colou?r)/i;

// Older reports can disclose a non-blind review in the checklist alone.
export function reportedBlind(qa) {
  const disclosure = /\b(?:non[- ]blind|not (?:a )?blind|no (?:fue |es |era )?(?:a )?cieg[ao]s?|no fue (?:una )?revisi[oó]n ciega)\b/i;
  for (const { question, answer, evidence } of qa.checks) {
    if (disclosure.test(evidence) || (answer === 'yes' && disclosure.test(question))) return false;
    if (answer === 'no' && BLIND.test(question) && !disclosure.test(question)) return false;
  }
  return qa.blind ?? null;
}

export function prepareQa(projectDir, id) {
  const workDir = workItem(projectDir, id);
  const out = (name) => join(workDir, 'out', name);
  for (const name of ['video.mp4', 'sheet.jpg', 'cover.jpg']) {
    if (!existsSync(out(name))) throw new Error(`work/${id}/out/${name} is missing: run "shortforge render ${id}" first`);
  }
  // A blind review of an older script would pass for a review of this one.
  const read = (file) => (existsSync(join(workDir, file)) ? JSON.parse(readFileSync(join(workDir, file), 'utf8')) : null);
  const [plan, script] = ['render-plan.json', 'script.json'].map(read);
  const record = read(plan?.engine ? 'out/engine-report.json' : 'out/textBoxes.json');
  if (record && plan && script && record.sourceSha256 !== sourceHash(plan, script, projectDir)) {
    throw new Error(`work/${id}/out/video.mp4 is out of date: ${sourcesOf(plan)} changed since this render. Run "shortforge render ${id}" first`);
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
    ...(script ? { language: script.language } : {}), // numbers are written its way
    ...info,
    lufs: Number.isFinite(info.lufs) ? info.lufs : null,
    targetLufs: loadLoudness(projectDir),
    platform: name,
    safeArea,
  }, null, 2)}\n`);
  return target;
}
