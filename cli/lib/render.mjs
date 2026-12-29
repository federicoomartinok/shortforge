// Voice step, then render. Timing is written to render-plan.json from the real
// audio durations; layers a human or agent chose are kept.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { binary, DEFAULT_LAYERS, ffmpeg, RATE, render, standInOf, undrawable, writePcm, writeWav } from './engine.mjs';
import { COMPOSITION, NOT_MEASURED, readComposition, verdict, writeComposition } from './composition.mjs';
import { loadProvider, unknownVoice } from '../../providers/tts/index.mjs';
import { sha256 } from './hash.mjs';
import { listen, sceneFrames, scenePauses } from './cuts.mjs';
import { selectProfile } from './platforms.mjs';
import { alive, ATTEMPT, LOG, outcome, reason, startLog, warningLines } from './render-log.mjs';
import { BUILT_IN, checkShots, hashFiles, licensed, loadShortsEngine, locate, lookOf, refuseBuiltIn, renderShorts, SHORTS_ENGINE, sourceHash, translate } from './shorts-engine.mjs';
import { loadLoudness } from './source.mjs';
import { loadValidators } from './schemas.mjs';
import { loadStyle, styleRecord } from './style.mjs';
import { cutStills } from './stills.mjs';

const PAUSE = 0.3;
// What a render makes. "qa-input" is not one: a new render only takes it away. Nor is
// its log, which goes in after the video.
const OUTPUTS = ['out/audio', 'out/video.mp4', 'out/sheet.json', 'out/sheet.jpg', 'out/cover.jpg', 'out/textBoxes.json', 'out/engine-report.json', `out/${COMPOSITION}`, 'render-plan.json'];

/**
 * Moves what was built in "stage" over the item's files. The old ones are set
 * aside first, and come back if any file cannot be moved (a player holding it).
 */
export function swapIn(workDir, stage, rename = renameSync) {
  const done = [];
  const move = (from, to) => {
    mkdirSync(dirname(to), { recursive: true });
    rename(from, to);
    done.push([from, to]);
  };
  try {
    for (const path of ['qa-input', ...OUTPUTS]) {
      if (existsSync(join(workDir, path))) move(join(workDir, path), join(stage, 'old', path));
      if (existsSync(join(stage, path))) move(join(stage, path), join(workDir, path));
    }
  } catch (error) {
    let stuck = false;
    // Every file is tried, so one that stays put does not keep the others out.
    for (const [from, to] of done.reverse()) {
      try {
        rename(to, from);
      } catch {
        stuck = true;
      }
    }
    if (stuck) {
      throw Object.assign(new Error(`${error.message}. Some previous files could not be put back: they are in ${join(stage, 'old')}`), { keep: true });
    }
    throw error;
  }
}

export function workItem(projectDir, id) {
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Error('give a work item id, for example: shortforge render my-video');
  const dir = resolve(projectDir, 'work', id);
  if (!existsSync(dir)) throw new Error(`no such work item: work/${id}`);
  return dir;
}

// The sound of a recording as raw samples, as the track of a video keeps them.
const decode = (file, raw) => ffmpeg(['-y', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', '-f', 's16le', raw]);

// Names a recording goes by. Another kind of file that holds no sound is a
// mistake in the command; one of these that cannot be read is a take gone wrong.
const RECORDING = /\.(?:wav|mp3|m4a|aac|ogg|oga|opus|flac|wma|aif|aiff|amr|3gp|caf|m4b|qta|mp4|m4v|mov|mkv|webm)$/i;

const unreadable = (file) => `cannot read the audio file ${file}: it is not a sound recording, or it is damaged. Give --audio the recording of your voice (a .m4a, .mp3 or .wav file, like the ones a phone's voice recorder makes); if this is that file, record it again.`;

// Your own recording stays whole, as one track: nothing is cut out of it or put
// into it. Only the moments the scenes change are worked out from it.
function ownTrack(file, script, fps, audioDir) {
  binary(); // A missing FFmpeg says so itself, not that the recording is bad.
  const raw = join(audioDir, 'recording.pcm');
  // Read once, so the hash is of the bytes the video is made from, even if the
  // file is saved over while they are being decoded.
  const bytes = readFileSync(file);
  const source = join(audioDir, `source${extname(file)}`);
  writeFileSync(source, bytes);
  try {
    decode(source, raw);
  } catch {
    throw new Error(unreadable(file));
  } finally {
    rmSync(source);
  }
  const data = readFileSync(raw);
  rmSync(raw);
  if (!data.length) throw new Error(`the audio file ${file} is empty: it has no sound in it, so record it again`);
  const standIn = standInOf(bytes);
  writePcm(join(audioDir, 'recording.wav'), data, RATE, standIn);
  const samples = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
  const heard = listen(samples, RATE);
  const total = samples.length / RATE;
  const scenes = sceneFrames(script, heard, total, fps);
  const pauses = scenePauses(scenes.map((s) => s.frames), heard, total, fps);
  return { sha256: sha256(bytes), standIn, scenes: scenes.map((s, i) => ({ ...s, pauses: pauses[i] })) };
}

// Where a render that asks for another voice or engine leaves word that it has not
// finished. Outside the work folder, so the item's files stay as they were.
export const unfinished = (projectDir, id) => join(projectDir, '.render-pending', `${id}.json`);

// A video made before recordings were hashed only keeps the decoded sound.
function sameSound(file, track) {
  const folder = mkdtempSync(join(tmpdir(), 'sf-same-'));
  try {
    const raw = join(folder, 'recording.pcm');
    decode(file, raw);
    // Past the 44 bytes of the header writePcm puts before the samples.
    return readFileSync(raw).equals(readFileSync(track).subarray(44));
  } catch {
    return false;
  } finally {
    discard(folder);
  }
}

/** Whether these options ask for a voice, recording or engine the video there was not made with. */
function asksForAnother(workDir, { tts, voice, audio, engine }) {
  if (!existsSync(join(workDir, 'out', 'video.mp4'))) return false;
  let plan;
  try {
    plan = JSON.parse(readFileSync(join(workDir, 'render-plan.json'), 'utf8'));
  } catch {
    return Boolean(tts || voice || audio || engine);
  }
  // A plan names its engine only when it is not the built-in one.
  if (engine && engine !== (plan.engine ?? BUILT_IN)) return true;
  if (audio) {
    const file = resolve(audio);
    if (!(existsSync(file) && statSync(file).isFile())) return true;
    if (plan.recordingSha256) return sha256(readFileSync(file)) !== plan.recordingSha256;
    const track = join(workDir, 'out', 'audio', 'recording.wav');
    return !(plan.voice?.provider === 'file' && existsSync(track) && sameSound(file, track));
  }
  return Boolean((tts && tts !== plan.voice?.provider) || (voice && voice !== plan.voice?.name));
}

/** Whether a file has a sound track that can be read. */
function hasSound(file) {
  binary(); // A missing FFmpeg says so itself.
  try {
    ffmpeg(['-i', file, '-map', '0:a:0', '-t', '1', '-f', 'null', '-']);
    return true;
  } catch {
    return false;
  }
}

function usesRecording(workDir) {
  try {
    return JSON.parse(readFileSync(join(workDir, 'render-plan.json'), 'utf8')).voice.provider === 'file';
  } catch {
    return false;
  }
}

/** A voice or recording that cannot be meant: a mistake in the command, not a failed render. */
function mistyped(projectDir, workDir, { tts, voice, audio, engine }) {
  if (engine !== undefined && ![SHORTS_ENGINE, BUILT_IN].includes(engine)) return `unknown engine "${engine}": use --engine ${SHORTS_ENGINE}, or --engine ${BUILT_IN} for the usual one`;
  if (audio && tts) return 'use --audio <file> or --tts <voice>, not both';
  if (audio) {
    const file = resolve(audio);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return `no such audio file: ${audio}`;
    return !extname(file) || RECORDING.test(file) || hasSound(file) ? null : unreadable(file);
  }
  if (tts) return unknownVoice(tts, projectDir);
  return voice && usesRecording(workDir)
    ? 'this video uses your own recording: pass --audio <file> again (--voice does not apply to it)' : null;
}

/** What a render says at the end, in a few lines, whether or not its log could be written. */
function summary({ log, kept }, path, more = []) {
  const file = kept ? path : null;
  return [...warningLines(log, file).map((line) => `warning: ${line}`), ...more, outcome(log, file)];
}

/** What "check" will say about how the frames are put together. */
function compositionLines(workDir) {
  try {
    const { composition, reason: why } = readComposition(join(workDir, 'out'), loadValidators().composition);
    if (!composition) return [`problem: ${NOT_MEASURED}: ${why}`];
    const { errors, notes } = verdict(composition);
    return [...errors.map((line) => `problem: ${line}`), ...notes.map((line) => `note: ${line}`)];
  } catch (error) {
    return [`problem: what is wrong with the composition could not be read now (${error.message}): run "shortforge check"`];
  }
}

/** An error with more to say. A new one, as some do not let their message be changed. */
function saying(error, message) {
  const { message: _, stack: __, cause: ___, ...fields } = Object(error) === error ? error : {};
  return Object.assign(new Error(message, { cause: error }), fields);
}

/** The error of a render that failed, whole and once, and then the summary. */
function explained(error, log, id, previous) {
  return saying(error, [reason(error), ...summary(log.fail(error), `work/${id}/out/${ATTEMPT}`), ...(previous ? [`work/${id}/out/video.mp4 is still the previous video, not a new one.`] : [])].join('\n'));
}

/**
 * Makes the video. "onEnd" gets the lines to say at the end. A failed render says
 * that the video still there is not the one asked for.
 */
export async function renderItem(projectDir, id, options = {}) {
  const workDir = workItem(projectDir, id);
  const previous = existsSync(join(workDir, 'out', 'video.mp4'));
  const still = `\nThe render failed: work/${id}/out/video.mp4 is still the previous video, not a new one.`;
  // Said before anything is written, so an approved video stays approved.
  const typo = mistyped(projectDir, workDir, options);
  if (typo) throw new Error(previous ? typo + still : typo);
  let job;
  let log;
  try {
    job = prepare(projectDir, id, workDir, options);
    log = startLog(workDir, { id, engine: job.shorts ? SHORTS_ENGINE : BUILT_IN });
    job.log = log;
    // Also what it runs with: one that does not load is a render that never began.
    if (job.shorts) job.engine = await loadShortsEngine(options.load);
    if (!options.audio) job.provider = await loadProvider(job.providerName, projectDir);
    // Before the voice, which can take minutes.
    if (job.shorts) {
      log.stage('pictures');
      await checkShots(job.engine, job.asked, { id, script: job.script, projectDir });
    }
  } catch (error) {
    if (log) throw explained(error, log, id, previous);
    throw previous ? saying(error, reason(error) + still) : error;
  }
  if (!job.shorts && Object.keys(job.style).length) console.warn('warning: the built-in engine does not use "style" of shortforge.config.yaml: this video comes out with its usual look');
  const another = asksForAnother(workDir, options);
  const pending = unfinished(projectDir, id);
  // Written before anything else, so a render that is cut short counts too.
  const leaveWord = () => {
    mkdirSync(dirname(pending), { recursive: true });
    writeFileSync(pending, `${JSON.stringify({ id })}\n`);
  };
  if (another) leaveWord();
  let built;
  try {
    built = await build(projectDir, id, workDir, options, job);
    rmSync(pending, { force: true });
  } catch (error) {
    // Again: another render may have finished in between and taken it away.
    if (another) leaveWord();
    // "keep": the swap itself failed halfway, so its own message stands.
    throw explained(error, log, id, !error?.keep && existsSync(join(workDir, 'out', 'video.mp4')));
  }
  // Out of the "try": the video is in place, and nothing here may say the render failed.
  options.onEnd?.(summary(job.ended, `work/${id}/out/${LOG}`, job.shorts ? compositionLines(workDir) : []));
  return built;
}

/** Removing a leftover never fails a render: it says so and goes on. */
function discard(path) {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch (error) {
    console.warn(`warning: could not remove ${path} (${error.code ?? error.message}); delete it by hand`);
  }
}

// What a cut or failed render left. Not the folder of one still running, nor one
// holding previous files that a swap moved aside and may be their only copy.
function clearLeftovers(outDir, own) {
  for (const name of readdirSync(outDir)) {
    const stage = join(outDir, name);
    if (!name.startsWith('.staging-') || stage === own) continue;
    const owner = join(stage, 'pid');
    if (existsSync(owner) && alive(Number(readFileSync(owner, 'utf8')))) continue;
    if (existsSync(join(stage, 'old'))) {
      console.warn(`warning: ${stage} holds files of an earlier render that did not finish: check them, then delete it`);
      continue;
    }
    discard(stage);
  }
}

// The recording as it was given, read once so its hash is of the bytes used.
function keepRecording(file, audioDir) {
  const bytes = readFileSync(file);
  const copy = join(audioDir, `recording${extname(file)}`);
  writeFileSync(copy, bytes);
  return { file: copy, sha256: sha256(bytes), standIn: standInOf(bytes) };
}

// The voice as the plan keeps it. A video is tied to its plan, so with "standIn"
// there, the video is known for what it is without asking the voice module again.
const voiceOf = (voice, { standIn }) => ({ ...voice, ...(standIn ? { standIn } : {}) });

/** What build() does with shorts-engine, which times the scenes itself. */
async function buildShorts({ projectDir, id, stage, audioDir, script, asked, layers, pauses, fps, safeArea, provider, voice, audio, music, look, style, engine, log }) {
  const files = { scenes: layers.map((l) => ({ layers: l })), music, font: asked.font };
  const before = hashFiles(files, projectDir);
  const recording = audio ? keepRecording(resolve(audio), audioDir) : null;
  const takes = [];
  const words = [];
  if (!recording) {
    for (const [index, scene] of script.scenes.entries()) {
      log.stage('voice', scene.id);
      const { samples, sampleRate, words: times } = await provider.synthesize({
        text: scene.narration, language: script.language, voice: voice.name, projectDir,
      });
      words.push(times);
      takes.push(join(audioDir, `${index + 1}.wav`));
      writeWav(takes[index], samples, sampleRate, provider.standIn);
    }
  }
  const made = await renderShorts(engine, asked, { id, script, projectDir, workDir: join(stage, 'engine'), recording: recording?.file, takes, words, log });
  const plan = {
    id, width: 1080, height: 1920, fps, engine: SHORTS_ENGINE, voice: voiceOf(voice, recording ?? provider),
    ...(recording ? { recordingSha256: recording.sha256 } : {}),
    ...(music ? { music } : {}),
    ...look,
    scenes: script.scenes.map((scene, i) => ({
      scene: scene.id,
      seconds: Math.round(((made.scenes[i].end - made.scenes[i].start) / fps) * 10000) / 10000,
      ...(recording ? {} : { audio: `out/audio/${i + 1}.wav` }),
      ...(pauses[i] === undefined ? {} : { pauseAfter: pauses[i] }),
      layers: layers[i],
    })),
  };
  writeFileSync(join(stage, 'render-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
  const [mp4, sheet, cover, report] = ['video.mp4', 'sheet.jpg', 'cover.jpg', 'engine-report.json'].map((name) => join(stage, 'out', name));
  renameSync(made.mp4, mp4);
  log.stage('stills');
  await cutStills(mp4, { scenes: made.scenes, fps, safeArea, sheet, cover });
  writeFileSync(report, `${JSON.stringify({
    id,
    engine: SHORTS_ENGINE,
    engineVersion: made.version,
    sourceSha256: sourceHash(plan, script, projectDir),
    videoSha256: sha256(readFileSync(mp4)),
    safeArea,
    style: styleRecord(style, look, projectDir),
  }, null, 2)}\n`);
  if (made.composition) {
    log.stage('measure');
    try {
      await writeComposition(join(stage, 'out'), { id, engine: SHORTS_ENGINE, engineVersion: made.version, composition: made.composition });
    } catch (error) {
      console.warn(`warning: could not measure the composition of the video (${error.message})`); // "check" does not take it as good
    }
  }
  // Last, so the hash in the report is of the files the video was made from.
  for (const [asset, hash] of hashFiles(files, projectDir)) {
    if (hash !== before.get(asset)) throw new Error(`${asset} changed while the video was being made: render again`);
  }
  log.finish(stage, made.version);
  return { mp4, sheet, cover, report };
}

/**
 * What a render needs, read and checked. It writes nothing, so whatever is
 * refused here leaves the previous video, and its approval, as they were.
 */
function prepare(projectDir, id, workDir, { tts, voice, audio, engine }) {
  const validators = loadValidators();
  const read = (name, required) => {
    const file = join(workDir, `${name}.json`);
    if (!existsSync(file)) {
      if (required) throw new Error(`work/${id}/${name}.json is missing`);
      return null;
    }
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (!validators[name](data)) throw new Error(`work/${id}/${name}.json is invalid: run "shortforge check"`);
    return data;
  };
  const lufs = loadLoudness(projectDir);
  const style = loadStyle(projectDir);
  const script = read('script', true);
  const idea = read('idea');
  const previous = read('render-plan');
  const unreadable = undrawable(script, previous);
  if (unreadable.length) throw new Error(unreadable.join('\n'));
  const shorts = (engine ?? previous?.engine) === SHORTS_ENGINE;
  if (previous && !shorts) refuseBuiltIn(previous);
  const fps = previous?.fps ?? 30;
  const providerName = audio ? 'file' : tts ?? previous?.voice.provider ?? 'silent';
  if (providerName === 'file' && !audio) throw new Error('this video uses your own recording: pass --audio <file> again');
  const voiceName = audio ? basename(audio) : voice ?? (previous?.voice.provider === providerName ? previous.voice.name : undefined);
  const voicePlan = { provider: providerName, ...(voiceName ? { name: voiceName } : {}) };
  const layersOf = (scene) => previous?.scenes.find((s) => s.scene === scene.id)?.layers ?? DEFAULT_LAYERS;
  const pauses = script.scenes.map((scene) => previous?.scenes.find((s) => s.scene === scene.id)?.pauseAfter);
  const { safeArea } = selectProfile(projectDir, idea);
  let asked = null;
  if (shorts) {
    asked = translate({ id, script, layers: script.scenes.map(layersOf), fps, safeArea, lufs, voice: providerName, music: previous?.music, look: lookOf(previous), style, pauses, order: previous?.scenes.map((s) => s.scene) ?? [] });
    locate(asked, projectDir, id);
  } else {
    // The built-in engine draws the first picture of each scene.
    for (const scene of script.scenes) {
      const picture = layersOf(scene).find((l) => l.type === 'image');
      if (picture) licensed(projectDir, picture.asset, id);
    }
  }
  return { lufs, style, script, previous, shorts, fps, providerName, voiceName, voicePlan, layersOf, pauses, safeArea, asked };
}

async function build(projectDir, id, workDir, { audio }, job) {
  const { lufs, style, script, previous, shorts, fps, providerName, voiceName, voicePlan, layersOf, pauses, safeArea, asked, engine, provider, log } = job;

  // Everything is built aside and swapped in at the end, so a render that fails
  // leaves the previous video, its files and its QA folder as they were.
  mkdirSync(join(workDir, 'out'), { recursive: true });
  const stage = mkdtempSync(join(workDir, 'out', '.staging-'));
  writeFileSync(join(stage, 'pid'), String(process.pid));
  let keep = false;
  const audioDir = join(stage, 'out', 'audio');
  mkdirSync(audioDir, { recursive: true });
  const finish = (built) => {
    swapIn(workDir, stage);
    // The new video is in place: nothing from here on may say the render failed.
    job.ended = log.end();
    clearLeftovers(join(workDir, 'out'), stage);
    return Object.fromEntries(Object.entries(built).map(([key, file]) => [key, join(workDir, 'out', basename(file))]));
  };
  try {
    if (shorts) {
      return finish(await buildShorts({
        projectDir, id, stage, audioDir, script, asked, layers: script.scenes.map(layersOf), pauses, fps, safeArea, provider, voice: voicePlan, audio, music: previous?.music, look: lookOf(previous), style, engine, log,
      }));
    }
    log.stage('voice');
    const scenes = [];
    const own = audio ? ownTrack(resolve(audio), script, fps, audioDir) : null;
    for (const [index, scene] of script.scenes.entries()) {
      let frames = own?.scenes[index].frames;
      if (!own) {
        log.stage('voice', scene.id);
        const { samples, sampleRate } = await provider.synthesize({
          text: scene.narration, language: script.language, voice: voiceName, projectDir,
        });
        writeWav(join(audioDir, `${index + 1}.wav`), samples, sampleRate, provider.standIn);
        // A separate take per scene, with a short pause after each.
        frames = Math.ceil((samples.length / sampleRate + PAUSE) * fps);
      }
      scenes.push({
        scene: scene.id,
        // Whole frames, so audio and video stay aligned.
        seconds: Math.round((frames / fps) * 10000) / 10000,
        ...(own ? {} : { audio: `out/audio/${index + 1}.wav` }),
        ...(own?.scenes[index].estimated ? { estimatedStart: true } : {}),
        ...(own ? { pauses: own.scenes[index].pauses } : {}),
        layers: layersOf(scene),
      });
    }
    const plan = {
      id, width: 1080, height: 1920, fps,
      voice: voiceOf(voicePlan, own ?? provider),
      ...(own ? { track: 'out/audio/recording.wav', recordingSha256: own.sha256 } : {}),
      scenes,
    };
    writeFileSync(join(stage, 'render-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
    log.stage('render'); // the sheet and the cover too
    const built = await render(plan, { script, safeArea, projectDir, workDir: stage, lufs });
    log.finish(stage);
    return finish(built);
  } catch (error) {
    keep = Boolean(error?.keep);
    throw error;
  } finally {
    if (!keep) discard(stage);
  }
}
