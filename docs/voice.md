# Voice

ShortForge ships **no voice model**, and no Spanish voice. It ships `silent`,
which makes a draft: no sound, timing estimated from the word count. `check`
refuses to approve a silent draft, so a video needs a real voice first.

## What we use

We run a **local voice model (Qwen3, VoiceDesign) on our own PC**, one process at a
time: the model needs the machine's GPU and memory, so scenes are voiced in
sequence, not in parallel. That is our setup, not a requirement. The voice is
interchangeable: ShortForge only needs audio.

## Record yourself with your phone

The shortest way to a first video you can approve: your own voice, no model and
nothing to write. You need [ShortForge installed](getting-started.md#install).
This uses the demo video, so the text is ready.

**1. Record these four lines in one take**, with the voice recorder of your
phone, in a quiet room. Stay silent for about a second between lines: that pause
is where the picture changes.

1. It may rain glass here, sideways. Winds reach about 5,400 mph.
2. It is 63 light-years from Earth.
3. Its year lasts just 2.2 days.
4. Follow Pocket Orbit for more.

**2. Make a project for it, with the demo video.** From the `shortforge` folder:

```sh
shortforge init --dir ../voice-try --tool claude
cp examples/demo-channel/channel/profile.md ../voice-try/channel/
cp -r examples/demo-channel/work/glass-rain ../voice-try/work/
```

`../voice-try` sits next to `shortforge` and must not exist yet. Write your own AI
tool in `--tool` (`codex`, for Codex;
[the others](getting-started.md#install)). Copy your recording into that folder and
name it `my-voice.m4a`. Most phone recorders save `.m4a`;
if yours saves `.mp3` or `.wav`, keep that ending and use it in the next command.
Keeping it there, outside the `shortforge` folder, means your voice cannot end up
in a commit of the repository.

**3. Make the video:**

```sh
shortforge render glass-rain --dir ../voice-try --audio ../voice-try/my-voice.m4a
shortforge check --dir ../voice-try
```

The video is `../voice-try/work/glass-rain/out/video.mp4`. `check` must end
without errors. A note that a scene "starts at an estimate" means the pauses did
not show where scenes change: record again, or keep it only after looking at
every change.

**4. Have it reviewed.** Nothing can be approved before a blind review: a reader
who has not seen the script looks at still frames. Open the `voice-try` folder
in your AI tool (with Codex, first type `/hooks` and trust the ShortForge hooks)
and ask:

> Run the blind QA of glass-rain.

**5. Watch the video. If it is what you want, approve it:**

```sh
shortforge approve glass-rain --by "Your Name" --dir ../voice-try
```

This records your OK for that exact file, in `work/glass-rain/approval.json`.
Nothing is published. If you render again, approve again.

### Why the silent draft cannot be approved

Without a voice, `render` makes a silent draft to look at the pictures and the
timing. It is not a video to publish, so `approve` refuses it. To see that, use a
second project, so the video you approved stays as it is:

```sh
shortforge init --dir ../silent-try
cp -r examples/demo-channel/work/glass-rain ../silent-try/work/
shortforge render glass-rain --dir ../silent-try --tts silent
shortforge approve glass-rain --by "Your Name" --dir ../silent-try
```

The last command ends with `a silent draft cannot be approved: render with a real
voice`. That is the point where you record, as above.

## Two ways to bring your own voice

In a channel, keep your recordings in its `recordings/` folder, one per video,
named by its id (`recordings/glass-rain.m4a`): that is where an agent looks.

**1. A finished recording.** Record or generate the narration for the whole video
with anything you like, then:

```sh
shortforge render <id> --audio narration.wav
```

The recording stays whole, as one track: nothing is inserted or cut out, and it
is levelled to -14 LUFS, or to your channel's `audio.lufs`.

**Pause briefly and naturally at each punctuation mark, and for about a second
between lines, never that long inside a line.** Here a line is a scene. Scenes change at the longest pauses when there is one for each change, each of
0.8 seconds or more, about where the amount of text before it says, and no other
pause competes for that spot. Otherwise ShortForge guesses, from the pause nearest
to where the words of each `narration` put the change, and `check` says so for
every one. A sure answer can still be wrong when a pause inside a sentence is
much longer (more than one and a half times) than the one between scenes right
beside it.

Captions change after the pause at each punctuation mark; `check` names the scenes where one may change visibly early or late: more than
2.5 seconds of speech from any pause, or beside a long one no punctuation
explains. A pause is at least
0.15 seconds of quiet, well under the level of the voice, so background noise or
music can hide it. `render-plan.json` records
`voice.provider: "file"`. A recording cannot bring the times of its words: they are
worked out from the sound. To render again, pass `--audio` again (it is not
silently replaced by a silent voice). Use `--audio` or `--tts`, not both.

If a render with another voice, recording or engine fails, the video there is still the
previous one, so `check`, `approve` and `publish-plan` refuse it until a render
works: run that render again, or render with the previous voice and engine.

**2. A text-to-speech of your own (the hook).** Create `tts/<name>.mjs` in your
project, exporting one function:

```js
// tts/mine.mjs
export async function synthesize({ text, language, voice, projectDir }) {
  // call your model or service here, and return mono audio:
  return { samples: new Float32Array(/* ... */), sampleRate: 24000 };
}
```

Then `shortforge render <id> --tts mine [--voice <name>]`. If you already have such a
module, copy it to `tts/<name>.mjs` and use `--tts <name>`. It is called once per
scene, so the timing follows the real audio. If your voice also knows when it says
each word, return `words` beside `samples`: a list of `{ word, start, end }` with the
words of `text` in order, in seconds from the start of that audio. shorts-engine uses
them for the captions and for `@word`; without them it works the times out from the
sound. The built-in engine does not use them. If you run a heavy model, keep the
one-process-at-a-time rule inside your module. The module is your own code and
runs with your permissions; ShortForge never plays the audio, and neither should
your module (AGENTS.md rule 5).

**A module that makes no voice says so.** The examples use `tts/tones.mjs`, which makes
tones. It declares it with one line, `export const standIn = 'tones';`, and `render`
writes that in `render-plan.json` (`voice.standIn`) and inside each audio file it makes. `check`
then calls the video a demonstration, and `approve` and `schedule run` refuse it: choose
a voice and render again. Write the same line in any module of your own whose sound is
only a stand-in. A module without it counts as a real voice: ShortForge does not judge
by the sound. So a copy of `tones.mjs` from before 2026-12-28 needs that line, and a
video made with it needs a new render to be marked.

Check the license of whatever model you plug in, and whether the network wants a
synthetic-voice label.
