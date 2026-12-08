// The only writer of approval.json. It needs a person at a terminal.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { checkWork } from './check.mjs';
import { workItem } from './render.mjs';
import { loadValidators } from './schemas.mjs';
import { seal } from './seal.mjs';

async function askAtTerminal(question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('approve needs a person at an interactive terminal: run it yourself, not through an agent or a pipe');
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

export async function approve(projectDir, id, { platforms, by, ask = askAtTerminal, env = process.env } = {}) {
  const dir = workItem(projectDir, id);
  const video = join(dir, 'out', 'video.mp4');
  if (!existsSync(video)) throw new Error(`work/${id}/out/video.mp4 is missing: run "shortforge render ${id}" first`);
  if (!platforms?.length || !by) throw new Error('approve needs --platforms <list> and --by <your name>');
  const videoSha256 = createHash('sha256').update(readFileSync(video)).digest('hex');
  const approval = { id, approvedBy: by, approvedAt: new Date().toISOString(), video: 'out/video.mp4', videoSha256, platforms };
  if (!loadValidators().approval(approval)) throw new Error('invalid platform: use youtube, tiktok, instagram or facebook');

  const code = videoSha256.slice(0, 8);
  const answer = await ask(`Approving work/${id}/out/video.mp4 for ${platforms.join(', ')}.\nWatch it first. To approve, type ${code}: `);
  if (answer.trim() !== code) throw new Error('not approved: the code did not match');

  const file = join(dir, 'approval.json');
  const previous = existsSync(file) ? readFileSync(file) : null;
  writeFileSync(file, `${JSON.stringify(seal(approval, env), null, 2)}\n`);
  const errors = checkWork(projectDir, { env }).errors.filter((error) => error.startsWith(`work/${id}/`));
  if (errors.length) {
    if (previous) writeFileSync(file, previous);
    else rmSync(file);
    throw new Error(`not approved, fix these first:\n${errors.join('\n')}`);
  }
  return file;
}
