// Voice step, then render. Timing is written to render-plan.json from the real
// audio durations; layers a human or agent chose are kept.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { writeWav } from '../../engine/audio.mjs';
import { render } from '../../engine/index.mjs';
import { ffmpeg } from '../../engine/ffmpeg.mjs';
import { loadProvider } from '../../providers/tts/index.mjs';
import { selectProfile } from './platforms.mjs';
import { loadValidators } from './schemas.mjs';

const PAUSE = 0.3;

export function workItem(projectDir, id) {
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Error('give a work item id, for example: shortforge render my-video');
  const dir = resolve(projectDir, 'work', id);
  if (!existsSync(dir)) throw new Error(`no such work item: work/${id}`);
  return dir;
}

// Your own recording, cut into the scenes in proportion to their narration.
function sliceAudio(file, script, audioDir) {
  const log = ffmpeg(['-i', file, '-f', 'null', '-']);
  const match = log.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!match) throw new Error(`cannot read the audio file ${file}`);
  const total = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  const words = script.scenes.map((scene) => Math.max(1, scene.narration.split(/\s+/).filter(Boolean).length));
  const all = words.reduce((a, b) => a + b, 0);
  let start = 0;
  return words.map((count, index) => {
    const length = total * count / all;
    const out = join(audioDir, `${index + 1}.wav`);
    ffmpeg(['-y', '-ss', String(start), '-t', String(length), '-i', file, '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', out]);
    start += length;
    return length;
  });
}

export async function renderItem(projectDir, id, { tts, voice, audio } = {}) {
  const workDir = workItem(projectDir, id);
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

  // A render that fails halfway must not leave an older video that still looks valid.
  for (const stale of ['out/video.mp4', 'out/sheet.jpg', 'out/cover.jpg', 'out/textBoxes.json', 'qa-input']) {
    rmSync(join(workDir, stale), { recursive: true, force: true });
  }

  const audioDir = join(workDir, 'out', 'audio');
  rmSync(audioDir, { recursive: true, force: true });
  mkdirSync(audioDir, { recursive: true });
  const scenes = [];
  const lengths = audio ? sliceAudio(resolve(audio), script, audioDir) : null;
  for (const [index, scene] of script.scenes.entries()) {
    let length;
    if (lengths) length = lengths[index];
    else {
      const { samples, sampleRate } = await provider.synthesize({
        text: scene.narration, language: script.language, voice: voiceName, projectDir,
      });
      writeWav(join(workDir, `out/audio/${index + 1}.wav`), samples, sampleRate);
      length = samples.length / sampleRate;
    }
    const audioPath = `out/audio/${index + 1}.wav`;
    const old = previous?.scenes.find((s) => s.scene === scene.id);
    scenes.push({
      scene: scene.id,
      // Whole frames, so audio and video stay aligned.
      seconds: Math.round(Math.ceil((length + PAUSE) * fps) / fps * 10000) / 10000,
      audio: audioPath,
      layers: old?.layers ?? [{ type: 'background' }, { type: 'text' }, { type: 'caption' }],
    });
  }
  const plan = {
    id, width: 1080, height: 1920, fps,
    voice: { provider: providerName, ...(voiceName ? { name: voiceName } : {}) },
    scenes,
  };
  writeFileSync(join(workDir, 'render-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
  const profile = selectProfile(projectDir, idea);
  return render(plan, { script, safeArea: profile.safeArea, projectDir, workDir });
}
