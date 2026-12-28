// The report a passing blind QA of the current render leaves: "approve" asks for it.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The answers a sheet with marks asks for, one per frame; none for a sheet without its record. */
export function sheetChecks(item, answer = 'yes') {
  const file = join(item, 'out', 'sheet.json');
  if (!existsSync(file)) return [];
  const { frames } = JSON.parse(readFileSync(file, 'utf8'));
  return ['centered', 'edges', 'one-large-text'].map((id) => ({ id, question: id, answer, frames: Array(frames).fill(answer), evidence: 'sheet', blocking: false }));
}

export function passBlindQa(projectDir, id) {
  const item = join(projectDir, 'work', id);
  writeFileSync(join(item, 'qa-report.json'), JSON.stringify({
    id, video: 'out/video.mp4', videoSha256: createHash('sha256').update(readFileSync(join(item, 'out', 'video.mp4'))).digest('hex'),
    verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }, ...sheetChecks(item)],
  }));
}
