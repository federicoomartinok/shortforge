// The only place that talks to the FFmpeg binary. Nothing here plays media:
// analysis writes to the null muxer.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import ffmpegPath from 'ffmpeg-static';

export function binary() {
  const path = process.env.SHORTFORGE_FFMPEG || ffmpegPath;
  if (!path || !existsSync(path)) {
    throw new Error('FFmpeg binary not found. Reinstall dependencies (npm ci) or set SHORTFORGE_FFMPEG.');
  }
  return path;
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

/** Size, frame rate, duration and integrated loudness (EBU R128) of a file. */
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
    seconds: Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]),
    hasAudio,
    // Digital silence has no finite loudness.
    lufs: hasAudio && integrated ? (Number.isFinite(Number(integrated[1])) ? Number(integrated[1]) : -Infinity) : null,
  };
}
