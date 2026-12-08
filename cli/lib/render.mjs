// Voice step, then render. Timing is written to render-plan.json from the real
// audio durations; layers a human or agent chose are kept.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeWav } from '../../engine/audio.mjs';
import { render } from '../../engine/index.mjs';
import { getProvider } from '../../providers/tts/index.mjs';
import { selectProfile } from './platforms.mjs';
import { loadValidators } from './schemas.mjs';

const PAUSE = 0.3;

export function workItem(projectDir, id) {
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Error('give a work item id, for example: shortforge render my-video');
  const dir = resolve(projectDir, 'work', id);
  if (!existsSync(dir)) throw new Error(`no such work item: work/${id}`);
  return dir;
}

export async function renderItem(projectDir, id, { tts, voice } = {}) {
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
  const providerName = tts ?? previous?.voice.provider ?? 'silent';
  const provider = getProvider(providerName);
  const voiceName = voice ?? (previous?.voice.provider === providerName ? previous.voice.name : undefined);

  // A render that fails halfway must not leave an older video that still looks valid.
  for (const stale of ['out/video.mp4', 'out/sheet.jpg', 'out/cover.jpg', 'out/textBoxes.json', 'qa-input']) {
    rmSync(join(workDir, stale), { recursive: true, force: true });
  }

  const audioDir = join(workDir, 'out', 'audio');
  rmSync(audioDir, { recursive: true, force: true });
  mkdirSync(audioDir, { recursive: true });
  const scenes = [];
  for (const [index, scene] of script.scenes.entries()) {
    const { samples, sampleRate } = await provider.synthesize({
      text: scene.narration, language: script.language, voice: voiceName, projectDir,
    });
    const audio = `out/audio/${index + 1}.wav`;
    writeWav(join(workDir, audio), samples, sampleRate);
    const old = previous?.scenes.find((s) => s.scene === scene.id);
    scenes.push({
      scene: scene.id,
      // Whole frames, so audio and video stay aligned.
      seconds: Math.round(Math.ceil((samples.length / sampleRate + PAUSE) * fps) / fps * 10000) / 10000,
      audio,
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
