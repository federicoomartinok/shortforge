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
const KINDS = 4; // lines of warnings in a summary, at most
const SCENES = 8; // named in one line

/** What went wrong, also when what was thrown is not an error. */
export const reason = (error) => error?.message ?? String(error);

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

/** Starts the log of a render. "stage" closes the stage before it, and can say the scene it is at. */
export function startLog(workDir, { id, engine }) {
  const file = join(workDir, 'out', ATTEMPT);
  const run = randomUUID();
  const began = performance.now();
  const startedAt = new Date().toISOString();
  const stages = [];
  const warnings = [];
  let complained = false;
  let at; // the scene the stage is at, when it goes one by one
  let open = null; // the stage going on, and when it began
  let finished = null; // the log of the video, until it is in place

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
      return true;
    } catch (error) {
      try {
        rmSync(part, { force: true });
      } catch { /* the warning below names the folder */ }
      if (!complained) console.warn(`warning: could not write ${path} (${error.code ?? error.message}): the times of this render may not be kept`);
      complained = true;
      return false;
    }
  };
  const save = () => write(file, { ...record('running', at === undefined ? {} : { scene: at }), pid: process.pid });
  const close = (status) => {
    if (open) Object.assign(open.entry, { seconds: round(performance.now() - open.since), status });
    open = null;
  };
  const beat = setInterval(save, BEAT);
  beat.unref();
  save();

  return {
    stage(name, scene) {
      if (open?.entry.stage === name && scene === at) return;
      at = scene;
      if (open?.entry.stage !== name) {
        close('done');
        open = { entry: { stage: name, seconds: 0, status: 'running' }, since: performance.now() };
        stages.push(open.entry);
      }
      save();
    },
    /** "problem" and "todo" are its short version, for the summary. */
    warning({ code, scenes = [], problem, todo, message }) {
      warnings.push({
        code, ...(scenes.length > 1 ? { scenes } : scenes.length ? { scene: scenes[0] } : {}), ...(problem ? { problem } : {}), todo: redact(todo), message: redact(message),
      });
      save();
    },
    /** The video is made, still aside in "stage": its log waits for it. */
    finish(stage, engineVersion) {
      close('done');
      finished = record('finished', { ...(engineVersion ? { engineVersion } : {}), videoSha256: sha256File(join(stage, 'out', 'video.mp4')) });
    },
    /**
     * The video is in place, and its log goes next to it. Not together with the
     * video, or a program with the old log open would cost a good one. What another
     * render left meanwhile stays.
     */
    end() {
      clearInterval(beat);
      const kept = write(join(workDir, 'out', LOG), finished);
      try {
        if (readLog(file)?.run === run) rmSync(file, { force: true });
      } catch (error) {
        console.warn(`warning: could not remove ${file} (${error.code ?? error.message}); delete it by hand`);
      }
      return { log: finished, kept };
    },
    fail(error) {
      clearInterval(beat);
      close('stopped');
      const scene = error?.scenes?.length ? error.scenes.join(', ') : at;
      const failed = record('failed', { ...(scene === undefined ? {} : { scene }), error: redact(reason(error)) });
      return { log: failed, kept: write(file, failed) };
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

/** Rounded before it is split, or 119.7 would be "1 min 60 s". */
function time(seconds) {
  const tenths = Math.round(seconds * 10) / 10;
  const whole = Math.round(seconds);
  return tenths < 60 ? `${tenths} s` : `${Math.floor(whole / 60)} min ${whole % 60} s`;
}
const names = (scenes) => `${scenes.length > 1 ? `${scenes.length} scenes (` : 'scene '}${scenes.slice(0, SCENES).join(', ')}${scenes.length > SCENES ? ` and ${scenes.length - SCENES} more` : ''}${scenes.length > 1 ? ')' : ''}`;

/** One line on how a render went: how long it took, in all and by stage, and where its log is, if it has one. */
export function outcome({ status, pid, seconds, scene, stages }, file) {
  const times = stages.map((s) => `${s.stage} ${time(s.seconds)}`).join(', ');
  const last = stages.at(-1);
  const where = `${last ? ` in stage "${last.stage}"` : ''}${scene ? `, ${scene.includes(', ') ? 'scenes' : 'scene'} ${scene}` : ''}, after ${time(seconds)}${times ? ` (${times})` : ''}`;
  const rest = file ? `Full log: ${file}` : 'Its log could not be written.';
  if (status === 'finished') return `Rendered in ${time(seconds)}: ${times}. ${rest}`;
  if (status === 'failed') return `The render failed${where}. ${rest}`;
  return `${alive(pid) ? 'A render has not finished, and is' : 'The last render was cut short'}${where}. ${rest}`;
}

/**
 * A line for each kind of warning, with its scenes, what happens and what to do.
 * The log has every one in full: with no file to send to, no line is left out.
 */
export function warningLines({ warnings }, file) {
  const kinds = Map.groupBy(warnings, (w) => JSON.stringify([w.code, w.problem, w.todo]));
  const lines = [...kinds.values()].map((all) => {
    const scenes = [...new Set(all.flatMap((w) => w.scenes ?? (w.scene === undefined ? [] : [w.scene])))];
    const [{ code, problem, todo }] = all;
    return `${scenes.length ? `${names(scenes)}: ` : ''}${problem ? `${problem}. ` : ''}${todo} [${code}]`;
  });
  if (lines.length <= KINDS || !file) return lines;
  const rest = [...kinds.values()].slice(KINDS - 1).flat().length;
  return [...lines.slice(0, KINDS - 1), `${rest} more warnings of ${lines.length - KINDS + 1} other kinds: see ${file}`];
}
