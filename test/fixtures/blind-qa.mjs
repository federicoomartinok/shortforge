// The report a passing blind QA of the current render leaves: "approve" asks for it.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function passBlindQa(projectDir, id) {
  const item = join(projectDir, 'work', id);
  writeFileSync(join(item, 'qa-report.json'), JSON.stringify({
    id, video: 'out/video.mp4', videoSha256: createHash('sha256').update(readFileSync(join(item, 'out', 'video.mp4'))).digest('hex'),
    verdict: 'pass', checks: [{ question: 'Does it read?', answer: 'yes', evidence: 'sheet', blocking: true }],
  }));
}
