// The only place that talks to FFmpeg, which the user installs: it is not
// bundled. Nothing here plays media: analysis writes to the null muxer.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

const INSTALL = `Install FFmpeg 6 or newer:
  Windows  winget install Gyan.FFmpeg   (or: choco install ffmpeg)
  macOS    brew install ffmpeg
  Linux    sudo apt install ffmpeg
Then open a new terminal, or set SHORTFORGE_FFMPEG to the full path of the ffmpeg program.`;

// Windows has no execute bit; elsewhere a file that cannot run must not win.
const isProgram = (path) => {
  try {
    if (process.platform !== 'win32') accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** SHORTFORGE_FFMPEG if set, otherwise the first ffmpeg on the PATH. */
export function binary(env = process.env) {
  if (env.SHORTFORGE_FFMPEG) {
    if (isProgram(env.SHORTFORGE_FFMPEG)) return env.SHORTFORGE_FFMPEG;
    if (existsSync(env.SHORTFORGE_FFMPEG) && statSync(env.SHORTFORGE_FFMPEG).isFile()) {
      throw new Error(`SHORTFORGE_FFMPEG points to a file that is not executable: run chmod +x on it, or point to the ffmpeg program.\n${INSTALL}`);
    }
    throw new Error(`SHORTFORGE_FFMPEG does not point to a file.\n${INSTALL}`);
  }
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  // Relative PATH entries are skipped so a project folder cannot supply the program.
  const found = (env.PATH ?? env.Path ?? '').split(delimiter)
    .map((dir) => dir.replace(/^"(.*)"$/, '$1')) // Windows allows quoted entries
    .filter((dir) => isAbsolute(dir))
    .map((dir) => join(dir, name))
    .find(isProgram);
  if (found) return found;
  throw new Error(`FFmpeg was not found.\n${INSTALL}`);
}

export function version() {
  const path = binary();
  const result = spawnSync(path, ['-version'], { encoding: 'utf8' });
  const match = result.stdout?.match(/^ffmpeg version (\S+)/);
  if (!match) throw new Error(`${path} did not answer like FFmpeg`);
  return { path, version: match[1] };
}

/** What an installed FFmpeg lacks of the documented requirements. */
export function shortcomings(version, encoders) {
  const problems = [];
  // Git builds are not numbered ("N-1234-g..." or a date), so they are not judged.
  const major = version.match(/^n?(\d{1,2})\./)?.[1];
  if (major && Number(major) < 6) problems.push(`FFmpeg ${version} is too old: 6 or newer is required`);
  if (!/\blibx264\b/.test(encoders)) problems.push('this FFmpeg has no libx264 encoder, which rendering needs');
  return problems;
}

export function encoders() {
  return spawnSync(binary(), ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout ?? '';
}

/** What this FFmpeg says its AAC encoder accepts. Version numbers do not tell: some builds have none. */
export function aacHelp() {
  const result = spawnSync(binary(), ['-hide_banner', '-h', 'encoder=aac'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`FFmpeg could not describe its AAC encoder:\n${(result.stderr ?? String(result.error)).slice(-2000)}`);
  return result.stdout;
}

/** Runs FFmpeg and returns its log. */
export function ffmpeg(args) {
  const result = spawnSync(binary(), ['-hide_banner', '-nostdin', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (result.status !== 0) throw new Error(`ffmpeg failed:\n${(result.stderr ?? String(result.error)).slice(-2000)}`);
  return result.stderr;
}

// How long FFmpeg may go without progress. Its output time can stand still on a
// healthy encode, because the audio runs ahead: up to 13 frames at 30 fps and 23
// at 60 fps, measured with FFmpeg 9.1. So this limit must stay well above the
// time to draw one frame times those frames: 60 s / 23 is 2.6 s per frame, 2.7
// times the slowest measured in CI (975 ms on Windows, a made-up frame heavier
// than a normal one).
const STALL_MS = 60000;

const stalled = (ms, micros) => `FFmpeg stopped making progress while encoding the video: nothing advanced for ${ms / 1000} s, `
  + `at ${(micros / 1e6).toFixed(2)} s of the output, so it was stopped.
Run the render again. If it stops again, close other heavy programs or install another FFmpeg version (6 or newer).`;

/**
 * Starts FFmpeg reading from stdin. With "frames", the number of raw frames that
 * will be given to write(), an FFmpeg that stops advancing is killed. "stallMs"
 * and "start" are for tests.
 */
export function ffmpegPipe(args, { frames, stallMs = STALL_MS, start = (all, options) => spawn(binary(), all, options) } = {}) {
  const watched = frames !== undefined;
  const child = start(
    ['-hide_banner', '-loglevel', 'error', ...(watched ? ['-nostats', '-progress', 'pipe:1'] : []), ...args],
    { stdio: ['pipe', watched ? 'pipe' : 'ignore', 'pipe'] },
  );
  let log = '';
  let line = '';
  let encoded = 0;
  let micros = 0;
  let timer;
  let stall;
  const renew = () => {
    if (!watched || stall) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      stall = stalled(stallMs, micros);
      child.kill('SIGKILL');
      // A launcher between us and FFmpeg can leave its pipes open.
      for (const pipe of child.stdio) pipe?.destroy();
    }, stallMs);
  };
  // Until the first encoded frame, each write renews the limit (the encoder
  // takes in several first). After it, only a growing output time does: the
  // frame count can rise while nothing comes out. The last frame and the end of
  // the input give one more limit each, to empty the queues.
  child.stdout?.on('data', (chunk) => {
    const lines = (line + chunk).split(/\r?\n/);
    line = lines.pop();
    for (const entry of lines) {
      const [, key, text] = /^(frame|out_time_us)=(\d+)$/.exec(entry) ?? [];
      const value = Number(text);
      if (key === 'frame' && value > encoded) {
        if (!encoded || value === frames) renew();
        encoded = value;
      } else if (key === 'out_time_us' && value > micros) {
        micros = value;
        renew();
      }
    }
  });
  child.stderr.on('data', (chunk) => { log += chunk; });
  child.stdin.on('error', () => {}); // reported through the exit code
  child.stdin.on('finish', renew);
  const done = new Promise((resolve, reject) => {
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(stall ? `${stall}${log && `\n${log.slice(-2000)}`}` : `ffmpeg failed:\n${log.slice(-2000)}`));
    });
  });
  renew();
  /** Like stdin.write(): false means wait for "drain". */
  const write = (buffer) => {
    if (!encoded) renew();
    return child.stdin.write(buffer);
  };
  return { stdin: child.stdin, write, done };
}

// The stream line lists them after the pixel format, as in "yuv420p(tv, bt709,
// progressive)": one name when matrix, primaries and transfer agree, otherwise
// "matrix/primaries/transfer". What the file does not mark is left out.
function colorMarks(line) {
  const list = line.match(/, [a-z0-9]+\(([^)]*)\)/)?.[1].split(', ') ?? [];
  const range = list.find((word) => word === 'tv' || word === 'pc');
  const names = list.find((word) => word !== range && /^[a-z0-9-]+(\/[a-z0-9-]+){0,2}$/.test(word) && word !== 'progressive');
  const [matrix, primaries = matrix, transfer = matrix] = names?.split('/') ?? [];
  const marked = (name) => (name === 'unknown' ? undefined : name);
  return { range, matrix: marked(matrix), primaries: marked(primaries), transfer: marked(transfer) };
}

/** Size, frame rate, color marks, duration and integrated loudness (EBU R128) of a file. */
export function probe(file) {
  const log = ffmpeg(['-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-']);
  const input = log.slice(0, log.indexOf('Output #0'));
  const video = input.match(/Stream #0.*Video:.*?\b(\d{2,5})x(\d{2,5})\b.*?([\d.]+) fps/);
  const duration = input.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!video || !duration) throw new Error('no readable video stream');
  const hasAudio = /Stream #0.*Audio:/.test(input);
  const integrated = log.match(/Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+|-?inf|nan) LUFS/);
  return {
    width: Number(video[1]),
    height: Number(video[2]),
    fps: Number(video[3]),
    color: colorMarks(video[0]),
    seconds: Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]),
    hasAudio,
    // Digital silence has no finite loudness.
    lufs: hasAudio && integrated ? (Number.isFinite(Number(integrated[1])) ? Number(integrated[1]) : -Infinity) : null,
  };
}
