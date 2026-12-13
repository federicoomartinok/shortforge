// Voice step, then render. Timing is written to render-plan.json from the real
// audio durations; layers a human or agent chose are kept.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { RATE, writePcm, writeWav } from '../../engine/audio.mjs';
import { render } from '../../engine/index.mjs';
import { ffmpeg } from '../../engine/ffmpeg.mjs';
import { loadProvider } from '../../providers/tts/index.mjs';
import { sceneCuts, silences } from './cuts.mjs';
import { selectProfile } from './platforms.mjs';
import { loadValidators } from './schemas.mjs';

const PAUSE = 0.3;
// What a render makes. "qa-input" is not one: a new render only takes it away.
const OUTPUTS = ['out/audio', 'out/video.mp4', 'out/sheet.jpg', 'out/cover.jpg', 'out/textBoxes.json', 'render-plan.json'];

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

// Your own recording stays whole: it is only divided, at whole frames, into one
// file per scene, so that joined again it is the same sound.
function sliceAudio(file, script, fps, audioDir) {
  const raw = join(audioDir, 'recording.pcm');
  try {
    ffmpeg(['-y', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', '-f', 's16le', raw]);
  } catch {
    throw new Error(`cannot read the audio file ${file}`);
  }
  const data = readFileSync(raw);
  rmSync(raw);
  if (!data.length) throw new Error(`the audio file ${file} is empty`);
  const samples = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
  return sceneCuts(script, silences(samples, RATE), samples.length / RATE, fps).map((scene, index) => {
    const bytes = (frame) => ((frame * RATE) / fps) * 2;
    // The last frame may run past the recording: silence fills it.
    const slice = Buffer.alloc(bytes(scene.to) - bytes(scene.from));
    data.copy(slice, 0, bytes(scene.from), bytes(scene.to));
    writePcm(join(audioDir, `${index + 1}.wav`), slice, RATE);
    return scene;
  });
}

/** A failed render says that the video still there is not the one asked for. */
export async function renderItem(projectDir, id, options = {}) {
  const workDir = workItem(projectDir, id);
  try {
    return await build(projectDir, id, workDir, options);
  } catch (error) {
    // "keep": the swap itself failed halfway, so its own message stands.
    if (!error.keep && existsSync(join(workDir, 'out', 'video.mp4'))) {
      error.message += `\nThe render failed: work/${id}/out/video.mp4 is still the previous video, not a new one.`;
    }
    throw error;
  }
}

async function build(projectDir, id, workDir, { tts, voice, audio }) {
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
  const script = read('script', true);
  const idea = read('idea');
  const previous = read('render-plan');
  const fps = previous?.fps ?? 30;
  if (audio && tts) throw new Error('use --audio <file> or --tts <voice>, not both');
  if (audio && !existsSync(resolve(audio))) throw new Error(`no such audio file: ${audio}`);
  const providerName = audio ? 'file' : tts ?? previous?.voice.provider ?? 'silent';
  if (providerName === 'file' && !audio) throw new Error('this video uses your own recording: pass --audio <file> again');
  const provider = audio ? null : await loadProvider(providerName, projectDir);
  const voiceName = audio ? basename(audio) : voice ?? (previous?.voice.provider === providerName ? previous.voice.name : undefined);

  // Everything is built aside and swapped in at the end, so a render that fails
  // leaves the previous video, its files and its QA folder as they were.
  mkdirSync(join(workDir, 'out'), { recursive: true });
  const stage = mkdtempSync(join(workDir, 'out', '.staging-'));
  let keep = false;
  const audioDir = join(stage, 'out', 'audio');
  mkdirSync(audioDir, { recursive: true });
  try {
    const scenes = [];
    const own = audio ? sliceAudio(resolve(audio), script, fps, audioDir) : null;
    for (const [index, scene] of script.scenes.entries()) {
      let frames;
      if (own) frames = own[index].to - own[index].from;
      else {
        const { samples, sampleRate } = await provider.synthesize({
          text: scene.narration, language: script.language, voice: voiceName, projectDir,
        });
        writeWav(join(audioDir, `${index + 1}.wav`), samples, sampleRate);
        frames = Math.ceil((samples.length / sampleRate + PAUSE) * fps);
      }
      const audioPath = `out/audio/${index + 1}.wav`;
      const old = previous?.scenes.find((s) => s.scene === scene.id);
      scenes.push({
        scene: scene.id,
        // Whole frames, so audio and video stay aligned.
        seconds: Math.round((frames / fps) * 10000) / 10000,
        audio: audioPath,
        ...(own?.[index].sentenceEnds ? { sentenceEnds: own[index].sentenceEnds } : {}),
        ...(own?.[index].estimated ? { estimatedCaptions: true } : {}),
        layers: old?.layers ?? [{ type: 'background' }, { type: 'text' }, { type: 'caption' }],
      });
    }
    const plan = {
      id, width: 1080, height: 1920, fps,
      voice: { provider: providerName, ...(voiceName ? { name: voiceName } : {}) },
      scenes,
    };
    writeFileSync(join(stage, 'render-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
    const profile = selectProfile(projectDir, idea);
    const built = await render(plan, { script, safeArea: profile.safeArea, projectDir, workDir: stage });
    swapIn(workDir, stage);
    // With a whole new video in place, what a cut or failed swap left is of no use.
    for (const name of readdirSync(join(workDir, 'out'))) {
      if (name.startsWith('.staging-')) rmSync(join(workDir, 'out', name), { recursive: true, force: true });
    }
    return Object.fromEntries(Object.entries(built).map(([key, file]) => [key, join(workDir, 'out', basename(file))]));
  } catch (error) {
    keep = Boolean(error.keep);
    throw error;
  } finally {
    if (!keep) rmSync(stage, { recursive: true, force: true });
  }
}
