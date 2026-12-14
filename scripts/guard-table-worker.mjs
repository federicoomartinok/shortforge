// Compare the same on-disk fixture with both versions. No shell command is run.
import { parentPort, workerData } from 'node:worker_threads';
import { check } from '../hooks/protect-files.mjs';
import { check as original } from '../test/fixtures/main-guards/protect-files.mjs';
import { check as merged } from '../test/fixtures/merged-guards/protect-files.mjs';

const { baseline, commands, cwd } = workerData;
const previous = baseline === 'original' ? original : merged;
parentPort.postMessage(commands.map((command) => {
  const blocked = (guard) => guard({ event: 'pre-shell', cwd, command }).decision === 'block';
  const old = blocked(previous);
  // The original table also counts newly blocked commands.
  const current = (old || baseline === 'original') && blocked(check);
  return { command, old, current };
}));
