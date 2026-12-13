# Voice

ShortForge ships **no voice model**, and no Spanish voice. It ships `silent`,
which makes a draft: no sound, timing estimated from the word count. `check`
refuses to approve a silent draft, so a video needs a real voice first.

## What we use

We run a **local voice model (Qwen3, VoiceDesign) on our own PC**, one process at a
time: the model needs the machine's GPU and memory, so scenes are voiced in
sequence, not in parallel. That is our setup, not a requirement. The voice is
interchangeable: ShortForge only needs audio.

## Two ways to bring your own voice

**1. A finished recording.** Record or generate the narration for the whole video
with anything you like, then:

```sh
shortforge render <id> --audio narration.wav
```

The file is cut into the scenes in proportion to the words of each scene's
`narration`, mixed, and levelled to -14 LUFS, or to your channel's `audio.lufs`. `render-plan.json` records
`voice.provider: "file"`. To render again, pass `--audio` again (it is not
silently replaced by a silent voice). Use `--audio` or `--tts`, not both.

**2. A text-to-speech of your own (the hook).** Create `tts/<name>.mjs` in your
project, exporting one function:

```js
// tts/mine.mjs
export async function synthesize({ text, language, voice, projectDir }) {
  // call your model or service here, and return mono audio:
  return { samples: new Float32Array(/* ... */), sampleRate: 24000 };
}
```

Then `shortforge render <id> --tts mine [--voice <name>]`. It is called once per
scene, so the timing follows the real audio. If you run a heavy model, keep the
one-process-at-a-time rule inside your module. The module is your own code and
runs with your permissions; ShortForge never plays the audio, and neither should
your module (AGENTS.md rule 5).

Check the license of whatever model you plug in, and whether the network wants a
synthetic-voice label.
