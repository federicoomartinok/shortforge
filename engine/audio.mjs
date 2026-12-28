import { writeFileSync } from 'node:fs';
import { ffmpeg } from './ffmpeg.mjs';

export const TARGET_LUFS = -14;
export const SILENCE_LUFS = -60;
export const RATE = 48000;

// Goes inside the file of a take that is not a voice, so a copy of it still says so.
const MARK = 'ShortForge: not a voice, but ';

/** What a take was marked with, from the bytes of its file, or undefined. */
export function standInOf(bytes) {
  const at = bytes.indexOf(MARK);
  if (at === -1) return undefined;
  const start = at + MARK.length;
  return bytes.toString('utf8', start, start + 160).split(/\p{Cc}/u)[0].slice(0, 40) || 'other sounds';
}

// A comment, as WAV files carry them. Players and FFmpeg skip it.
function comment(text) {
  const words = Buffer.from(`${text}\0`);
  const padded = Buffer.concat([words, Buffer.alloc(words.length % 2)]);
  const chunk = Buffer.alloc(20);
  chunk.write('LIST', 0);
  chunk.writeUInt32LE(12 + padded.length, 4);
  chunk.write('INFOICMT', 8);
  chunk.writeUInt32LE(words.length, 16);
  return Buffer.concat([chunk, padded]);
}

/** Writes mono 16-bit PCM. "standIn" says what it has in place of a voice. */
export function writeWav(file, samples, sampleRate, standIn) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i * 2));
  writePcm(file, data, sampleRate, standIn);
}

/** Writes a WAV around mono 16-bit samples, byte for byte. */
export function writePcm(file, data, sampleRate, standIn) {
  const mark = standIn ? comment(MARK + standIn) : Buffer.alloc(0);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length + mark.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([header, data, mark]));
}

/**
 * Places each scene's audio in its time slot and normalizes the whole track. A
 * "track" (your own recording) is one take under all the scenes: it is used
 * whole, and only its end is filled up to "frames".
 */
export function mix(scenes, outFile, { track, frames, fps, lufs = TARGET_LUFS } = {}) {
  const inputs = [];
  const takes = track ? [] : scenes;
  const chains = takes.map(({ audioFile, seconds }, i) => {
    if (audioFile) inputs.push('-i', audioFile);
    else inputs.push('-f', 'lavfi', '-i', `anullsrc=r=${RATE}:cl=mono`);
    return `[${i}:a]aresample=${RATE},apad,atrim=0:${seconds},asetpts=N/SR/TB[a${i}]`;
  });
  let graph = `${chains.join(';')};${takes.map((_, i) => `[a${i}]`).join('')}concat=n=${takes.length}:v=0:a=1[out]`;
  if (track) {
    inputs.push('-i', track);
    graph = `[0:a]aresample=${RATE},apad,atrim=end_sample=${(frames * RATE) / fps}[out]`;
  }
  const joined = `${outFile}.joined.wav`;
  ffmpeg(['-y', ...inputs, '-filter_complex', graph, '-map', '[out]', '-c:a', 'pcm_s16le', joined]);

  // Two passes: measure, then correct with the measured values.
  const target = `I=${lufs}:TP=-1.5:LRA=11`;
  const log = ffmpeg(['-i', joined, '-af', `loudnorm=${target}:print_format=json`, '-f', 'null', '-']);
  const m = JSON.parse(log.slice(log.lastIndexOf('{'), log.lastIndexOf('}') + 1));
  const silent = !(Number(m.input_i) > SILENCE_LUFS);
  const filter = silent
    ? 'anull'
    : `loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  const leveled = `${outFile}.leveled.wav`;
  ffmpeg(['-y', '-i', joined, '-af', filter, '-ar', String(RATE), '-c:a', 'pcm_s16le', leveled]);

  // Speech with sharp peaks can stop short of the target. Close the gap with
  // plain gain, holding peaks under the same ceiling.
  const gap = silent ? 0 : lufs - integrated(leveled);
  const trim = Math.abs(gap) > 0.3 ? `volume=${gap.toFixed(2)}dB,alimiter=limit=0.84:level=false` : 'anull';
  ffmpeg(['-y', '-i', leveled, '-af', trim, '-ar', String(RATE), '-c:a', 'pcm_s16le', outFile]);
  return { silent };
}

function integrated(file) {
  const log = ffmpeg(['-i', file, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-']);
  return Number(log.match(/Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/)[1]);
}
