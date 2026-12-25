// What each render did: how long every stage took and what the engine warned about.
//
//   out/render-log.json      of the video that is there now, tied to it by its hash
//   out/render-attempt.json  of a render still going, or that failed or was cut
//                            short. The next one that finishes takes it away.
//
// The attempt is written from the start and every few seconds, so the times of a
// render that hangs or is killed are kept too. A log never makes a render fail.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { redact } from '../../providers/redact.mjs';
import { sha256File } from './hash.mjs';

export const LOG = 'render-log.json';
export const ATTEMPT = 'render-attempt.json';
const BEAT = 5000; // milliseconds between two writes with nothing new

const round = (ms) => Math.round(ms / 100) / 10;

export function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Starts the log of a render. "stage" closes the stage before it. */
export function startLog(workDir, { id, engine }) {
  const file = join(workDir, 'out', ATTEMPT);
  const run = randomUUID();
  const began = performance.now();
  const startedAt = new Date().toISOString();
  const stages = [];
  const warnings = [];
  let complained = false;
  let open = null; // the stage going on, and when it began

  const timed = () => stages.map((s) => (s === open?.entry ? { ...s, seconds: round(performance.now() - open.since) } : s));
  const record = (status, more = {}) => ({
    id, run, engine, status, startedAt, updatedAt: new Date().toISOString(), seconds: round(performance.now() - began), ...more, stages: timed(), warnings,
  });
  const write = (path, data) => {
    const part = `${path}.${run}.part`;
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(part, `${JSON.stringify(data, null, 2)}\n`);
      renameSync(part, path);
    } catch (error) {
      try {
        rmSync(part, { force: true });
      } catch { /* the warning below names the folder */ }
      if (!complained) console.warn(`warning: could not write ${path} (${error.code ?? error.message}): the times of this render may not be kept`);
      complained = true;
    }
  };
  const save = () => write(file, { ...record('running'), pid: process.pid });
  const close = (status) => {
    if (open) Object.assign(open.entry, { seconds: round(performance.now() - open.since), status });
    open = null;
  };
  const beat = setInterval(save, BEAT);
  beat.unref();
  save();

  return {
    stage(name) {
      if (open?.entry.stage === name) return;
      close('done');
      open = { entry: { stage: name, seconds: 0, status: 'running' }, since: performance.now() };
      stages.push(open.entry);
      save();
    },
    warning({ code, scene, message }) {
      warnings.push({ code, ...(scene === undefined ? {} : { scene }), message: redact(message) });
      save();
    },
    /** Writes the log of the video in "stage", still aside, to go in with it. */
    finish(stage, engineVersion) {
      close('done');
      write(join(stage, 'out', LOG), record('finished', { ...(engineVersion ? { engineVersion } : {}), videoSha256: sha256File(join(stage, 'out', 'video.mp4')) }));
    },
    /** The video is in place. What another render left meanwhile stays. */
    end() {
      clearInterval(beat);
      try {
        if (readLog(file)?.run === run) rmSync(file, { force: true });
      } catch (error) {
        console.warn(`warning: could not remove ${file} (${error.code ?? error.message}); delete it by hand`);
      }
    },
    fail(error) {
      clearInterval(beat);
      close('stopped');
      write(file, record('failed', { error: redact(error.message) }));
    },
  };
}

/** A log as it is on disk, or null when it is missing or is not one. */
export function readLog(file) {
  try {
    const log = JSON.parse(readFileSync(file, 'utf8'));
    return typeof log?.status === 'string' && Array.isArray(log.stages) && Array.isArray(log.warnings) ? log : null;
  } catch {
    return null;
  }
}

/** One line about a render that left no video, for "check". */
export function attemptLine({ status, pid, updatedAt, seconds, stages, error }) {
  const last = stages.at(-1);
  const times = stages.length > 1 ? ` (${stages.map((s) => `${s.stage} ${s.seconds} s`).join(', ')})` : '';
  const where = last ? `in stage "${last.stage}", ${last.seconds} s into it and ${seconds} s in all${times}` : `after ${seconds} s`;
  if (status === 'failed') return `the last render failed ${where}: ${String(error).split('\n').slice(0, 2).join(' ')}`;
  return `${alive(pid) ? 'a render has not finished:' : 'the last render was cut short'} ${where}, last heard of at ${updatedAt}`;
}
