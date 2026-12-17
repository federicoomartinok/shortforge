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

/** Runs FFmpeg and returns its log. */
export function ffmpeg(args) {
  const result = spawnSync(binary(), ['-hide_banner', '-nostdin', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (result.status !== 0) throw new Error(`ffmpeg failed:\n${(result.stderr ?? String(result.error)).slice(-2000)}`);
  return result.stderr;
}

/** Starts FFmpeg reading raw frames from stdin. */
export function ffmpegPipe(args) {
  const child = spawn(binary(), ['-hide_banner', '-loglevel', 'error', ...args], { stdio: ['pipe', 'ignore', 'pipe'] });
  let log = '';
  child.stderr.on('data', (chunk) => { log += chunk; });
  child.stdin.on('error', () => {}); // reported through the exit code
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed:\n${log.slice(-2000)}`))));
  });
  return { stdin: child.stdin, done };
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
