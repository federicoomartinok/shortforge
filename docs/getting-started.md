# Getting started

[Back to the README](../README.md)

## Install

You need [Node.js](https://nodejs.org) 22 or newer. To build videos you also
need **FFmpeg 6 or newer** (a free program for video and audio) with libx264, its
H.264 video encoder. ShortForge does not include FFmpeg:

| System | Command |
|---|---|
| Windows | `winget install Gyan.FFmpeg` or `choco install ffmpeg` |
| macOS | `brew install ffmpeg` |
| Linux (Ubuntu 24.04 or newer) | `sudo apt install ffmpeg` |

ShortForge looks for a full path in the `SHORTFORGE_FFMPEG` environment variable,
then in your `PATH`.

Ubuntu 22.04 installs FFmpeg 4.4, which is too old. See also
[third-party licenses](../THIRD_PARTY.md).

```sh
git clone https://github.com/federicoomartinok/shortforge
cd shortforge
npm ci          # installs the dependencies
npm link        # makes the `shortforge` command available

mkdir ../my-channel
cd ../my-channel
shortforge init --tool "claude,codex"
shortforge doctor
```

**Windows: "running scripts is disabled on this system".** The default PowerShell
policy refuses the `npm` and `shortforge` scripts. Use their `.cmd` versions,
which change nothing in your system: `npm.cmd ci`, `npm.cmd link`,
`shortforge.cmd init`, and so on. Your AI tool runs these commands too, so tell it
the same. If you would rather type `npm`, you can allow scripts for your user only,
with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. From then on, scripts
made on this computer run without a signature, and downloaded ones still need a
trusted one. `Set-ExecutionPolicy -Scope CurrentUser Undefined` takes it back.

**A session opened in the clone** is guarded too: the repository carries the
hook files for Claude Code and Codex. Codex skips them, like any project's,
until you approve them there.

**Codex: approve the hooks first.** Codex skips a project's hooks until you
approve them. In a test with Codex CLI 0.177.3, `codex exec` ran without them
and showed no notice. In your project folder, start `codex`, trust the folder, run `/hooks` and trust the
ShortForge hooks. Do it again when they change, for example after `shortforge
sync`. `doctor` cannot check this approval.

`init` creates your project, and `doctor` tells you whether the installation
works and whether the project is ready for a first video (channel profile and
voice). Keep only the tools you use in the `--tool` list. Recommended: `claude`
and `codex`. Also available, not tried: `gemini`, `cursor`, `opencode`, `devin`
(also Windsurf) and `copilot`, or `all`; for Antigravity, use `gemini`. If you want linked notes for Obsidian, add `--memory obsidian` to
this first `init` ([why](memory.md#using-obsidian-optional)).

Then describe your channel (name, tone, language) in `channel/profile.md`, open
the folder in your AI tool and ask it to produce a video about a topic.
The default silent draft cannot be approved. [Add a voice](voice.md) first: the
shortest way is to [record yourself with your phone](voice.md#record-yourself-with-your-phone).
Tell the agent which networks you want. It prepares the posts in
`work/<id>/publish-plan.json` and shows them with the video before asking for
approval. Before that it has the video reviewed by a reader who has not seen the
script (blind QA); without a passing review of that exact video, `approve`
refuses it. After approval, ask for the packet or run
`shortforge publish-plan <id> --assist tiktok` for a TikTok post.

## Try the demo video

The repository includes a made-up channel. From the `shortforge` folder:

```sh
npm run demo    # no internet and no accounts needed
shortforge check --dir examples/demo-channel
```

The animation in the README is the start of that demo video (`npm run demo:gif`
rebuilds it, plus a local mp4). Its [render plan layers](render-plan.md) draw
everything without image files.

The demo uses a **silent voice**, which makes a draft: no sound, timing estimated
from the number of words, and it cannot be approved. To give it a real voice, use
your own recording or plug in your own text-to-speech: see [voice](voice.md).

```sh
shortforge render glass-rain --dir examples/demo-channel --audio my-voice.wav
```

`check` looks at the finished video:

- picture size, frame rate and length;
- **color marks**: limited range and BT.709, the standard HD players read. A
  wrong mark is an error. A video rendered before the marks only gets a note:
  render it again to fix its colors;
- **loudness**, in LUFS, the unit for how loud audio sounds (target -14, give or
  take 1, or your own `audio.lufs` in `shortforge.config.yaml`; after changing it, render
  your videos again, as `check` measures each one against the current value.
  Rendering changes the file: an approved video then needs a new blind QA and
  your approval, and do not render a published one again, as `check` rejects a
  file that is not the one uploaded);
- that all text is inside the **safe area**, the part of the screen that the app's
  own buttons and captions do not cover. The margins are in
  `channel/platforms/*.json`. They are estimates, so adjust them to what the apps
  show today;
- with the built-in engine, that credits (`note`) and captions are at least 2% of the
  frame height (38 px of 1920), so they stay legible when the video is shown small.
  The render records each text's size in `out/textBoxes.json`.
  [shorts-engine](render-plan.md#number-credit-and-pauses) draws the credit smaller,
  on purpose, and `check` does not measure it;
- that the script, the settings and the images have not changed since the video
  was built.

A video rendered before the size was recorded fails `check` ("of unknown size"),
and so does one with smaller text. Both block `shortforge approve` and
`schedule run`: run `shortforge render` again, then approve again, because the
approval is for the exact video.

### The log of a render

`work/<id>/out/render-log.json` says how the video that is there was made:

- `stages`, with the seconds each one took: `pictures` (shorts-engine tries the
  pictures and clips), `voice`, `check` (it checks the whole video before drawing),
  `render`, `verify` (it reads the finished file back) and `stills` (the sheet and
  the cover). The built-in engine only has `voice` and `render`;
- `warnings`: what shorts-engine warned about, one by one, each with its `code`, its
  whole `message` and its `scene` or `scenes`;
- `videoSha256`: the video it is about. `check` ignores the log of any other.

A render still going, or that failed or was cut short, is in
`out/render-attempt.json` instead: the last stage is where it stopped, and `error`
says why, if it could. `check` shows it until a render finishes.

`render` ends with a short summary of this file: the time in all and by stage, and
a line for each kind of warning, with its scenes and what to do. `check` shows the
same lines as notes. An error is always shown whole.

### How each frame is put together

With shorts-engine, `work/<id>/out/composition.json` has where every text and
picture is in each scene, and where each text was found in the finished video. It
needs shorts-engine 0.3.0 or later; for a video made with an older one, `check` fails
and says that the composition was not measured. `render` ends with what is wrong, and
`check` says the same.

`check` fails when:

- the middle of a text is more than 8 pixels off the middle of the frame, or off the
  middle of the safe area when the platforms leave it far to one side (while a number
  counts up, only its last value);
- a text goes over the edge of a picture shown in a band, or is less than 30 pixels
  from it;
- two texts are less than 30 pixels apart, or 28 when they are read together, such
  as a number and its label;
- two of the large texts (the title, the number and the captions) are on screen at
  once for more than half a second;
- a text is not in the video where the engine says it is, by more than 6 pixels, or
  is not there at all;
- none of the texts could be measured, as over a picture full of light shapes.

It only notes a gap of less than 60 pixels, a band that takes less than 45% of the
frame, a clip under half its speed, and a text that could not be measured when
others could, with the reason. A video already approved or published is not failed for
any of this.

## Commands

| Command | What it does |
|---|---|
| `init` | Creates a project. Never overwrites your files. |
| `sync --tool "claude,cursor"` (or `all`) | Writes each tool's files. With `--check` it only reports what is out of date. |
| `doctor` | Checks your setup, tries the hooks, finds outdated files and says what the project still needs. |
| `render <id>` | Builds the video in `work/<id>/out/`: the mp4, a cover, a sheet of still frames and the position of every text. `--engine shorts-engine` uses the [new engine](render-plan.md#the-other-engine-shorts-engine). |
| `qa-prep <id>` | Copies what the blind reviewer may see into `work/<id>/qa-input/`. |
| `check` | Checks the artifacts, the facts, the approval and the video. |
| `approve <id> --by <name>` | Records that the owner said OK to this exact video, once its blind QA passed: writes `approval.json` with its sha1 and sha256 ([details](how-it-works.md#approving-a-video)). |
| `status` (or `estado`) | Lists your videos and where each one is. |
| `audit` (`--json`) | Reads the action logs and state files for what should not have happened: a send without approval, an unconnected network, an action left unresolved, a stored credential. Writes nothing; fits a daily timer ([details](harness.md#after-the-fact-shortforge-audit)). |
| `eval new --from-lesson <line>` | Starts an eval case from a line of `memory/lessons.md`. |
| `eval --offline` | Runs the example cases that the checks must accept or reject. |
| `eval --tool <claude\|codex\|gemini>` | Tries the script step inside that tool, using your account. |

`<id>` is the short name of one video, such as `glass-rain`.

## What is in the repository

| Path | Content |
|---|---|
| `AGENTS.md` | Rules for any agent. |
| `.agents/skills/` | `research`, `script`, `blind-qa`, `produce-video`, `publish-assist`, `measure`, `comments`, `connect-network` (optional API). |
| `roles/` | `orchestrator`, `researcher`, `scriptwriter`, `blind-qa`, `pre-qa`, `reviewer`, `social-manager`, `analyst`, `community`. |
| `schemas/` | What each artifact must contain. |
| `engine/` | The program that draws and builds the video. |
| `providers/tts/` | Voices (text to speech): `silent` and the hook for your own voice ([voice](voice.md)). |
| `hooks/` | The guard scripts. |
| `cli/` | The `shortforge` command. |
| `docs/` | [Tool support and limits](support.md), [design decisions](decisions/). |
