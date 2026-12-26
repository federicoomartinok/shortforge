# Changelog

## 2026-12-25

- **The blind review can see off-center texts.** The contact sheet no longer outlines
  the safe area, which was off center itself: it has a dashed line down the middle of
  each frame and a light shade over what the platforms cover. Three new questions, one
  answer per frame: are the texts centered, does any cross the edge of a picture, is
  there more than one large text? A "no" stops a video made with shorts-engine and is a
  note with the built-in engine. Videos already rendered keep their sheet, their review
  and their approval; a new render writes `out/sheet.json` and asks for the answers. The
  reviewer gets the sheet in pages of four frames, so none is shrunk when read, and
  `check` and `approve` say one line for each question with a "no", with the frames. They
  also say when a video still to be approved has no `out/sheet.json`, so nothing about
  centering is asked; a video already approved or published is never stopped by its sheet.
- **The Spanish README says what the English one does** about the first frame, shown
  when you ask for several videos, and about `auto`, the exception to "until you say OK".
- **[Record yourself](voice.md#record-yourself-with-your-phone) now makes a project**
  with `shortforge init`, where `doctor` and your AI tool work; a plain copy of the
  demo was not one. The README says the first frame is shown when you ask for
  several videos, and names `auto` next to "until you say OK".
- **Claude Code's deny rules also stop `git checkout` over files when words come
  between:** `git checkout -q -- file`, `git checkout HEAD -- file` and the same
  after `git -C folder`. A change of branch still passes. Known gaps, not stopped:
  `git checkout file` without `--`, and a dot for the whole folder with options, a
  ref or another folder before it (`git checkout -q .`, `git checkout HEAD .`,
  `git -C folder checkout .`).
- **`shortforge approve` says when a video will go public by itself:** a YouTube
  post in the publish plan with `"visibility": "public"` and a future
  `scheduledAt`. It names the network and the time, and under `auto` says that it
  holds if the policy goes back to `approve`. It asks nothing; in every other case
  it prints what it did before. The guides now name this exception to private
  uploads, and the message that asks for your OK names each post's visibility and
  time.
- **`check` fails when a text covers another one on screen at the same time**, with
  the built-in engine: a long, large title over a picture could cover its label. It
  names the scene, the texts and the pixels. Boxes that only cross where they are
  empty, and a video already approved or published, get a note. Drawing is
  unchanged.
- **Each render keeps a log:** `out/render-log.json` has how long every stage took and
  what shorts-engine warned about, with the code and the scene. `render` ends with a
  short summary of it, with equal warnings together, and `check` shows the same. One
  that fails or is cut short leaves its times and its error in
  `out/render-attempt.json`. Nothing to do; a video made before has no log
  ([the log of a render](getting-started.md#the-log-of-a-render)).
- **A video with 100 to 376 frames on its sheet renders, with shorts-engine.** A long
  one failed at the last step, with the video already made. More than 376 frames, about
  six minutes of video, still fail there: the sheet is taller than a JPEG can be. Cutting
  it takes much less memory too.
- **The guides ask for a calmer frame with shorts-engine:** a title in the first
  scene only, in the words the voice says; a number that comes in when the voice says
  it; full screen as the usual framing, without cropping a 1080p clip first; no slow
  motion under 0.5; `large` texts only when the person asks for them; and the label
  of an estimated figure says it is one.
- **The cover and the sheet have the colors of the video, with shorts-engine.** They
  came out darker. The ones already made change only when you render again.

## 2026-12-24

- **What a first video got stuck on, with shorts-engine:** a picture or a clip that is
  too small is refused before the voice is made; the cover shows the title when the
  first scene has one; a file outside the project, or a voice module that does not
  load, says what to do; `check` notes a picture that stays still for a whole scene;
  and the blind reviewer knows the language of the video.
- **An example for shorts-engine:** `npm run demo:shorts` draws and renders
  `examples/demo-channel/work/tall-tree`. The skills now say when to use each engine,
  and that `maxRetries` counts failed rounds.
- **A file that leaves the project through a linked folder is now refused**, with
  either engine, also when the whole `work/` is a link to another folder or disk.
  Keep the real folder inside the project. A project that is itself a link still works.
- **A look for the whole channel with shorts-engine:** `style` in
  `shortforge.config.yaml` sets the font, size, colors and more for every video, and
  the plan of a video can say otherwise ([the channel's style](render-plan.md#the-channels-style)).

## 2026-12-22

- **A simple short can be drawn with shorts-engine**, the new engine:
  `shortforge render <id> --engine shorts-engine`. It makes cards, pictures, a
  recorded voice and captions, and refuses by name what it cannot draw yet
  ([layers](render-plan.md#the-other-engine-shorts-engine)). Without the option
  nothing changes.
- **Video clips with shorts-engine:** a scene can show several pictures and clips in
  turn, each with its part, speed, framing, motion and moment
  ([pictures and clips](render-plan.md#pictures-and-clips)).
- **Background music with shorts-engine:** `music` in `render-plan.json`, with its
  license file. It stays under the voice and rises in long pauses
  ([music](render-plan.md#music)).
- **A number, a credit and pauses with shorts-engine:** a large `number` over
  a picture or a clip, the scene's `note` as a credit, `pauseAfter` for the silence
  after each scene, and the times of the words when your voice module gives them
  ([number, credit and pauses](render-plan.md#number-credit-and-pauses)).
- **Title and captions with shorts-engine:** `highlight` for some words of a title, and
  how many `words` and `lines` a caption takes, for the video or for one scene. Also,
  for the whole video, the height of the captions, how long a title stays and whether
  numbers count up ([title, captions and number](render-plan.md#title-captions-and-number)).
- **Node 22 is now the minimum.**

## 2026-12-21

- **The guards close three gaps.** A script written into the line can no longer
  move or rename the whole `work/`, `memory/` or `channel/` folder; the sound
  guard reads every shell in a line, also one inside another, and the PowerShell
  forms that open a quoted media file; and taking an element out of a Python list
  is no longer refused as a delete.

## 2026-12-19

- **Fewer annoyances for a first user:** in Codex the agent now says what
  turning the hooks on gains and where to do it; a downloaded file needs a yes
  to its name, size, source and license; recordings go in `recordings/`; the
  blind review fails a picture whose main thing is covered by text; and `check`
  names a caption estimate only when it may be visibly off.
- **The sound guard refuses less that makes no sound:** listing the computer's
  voices, and writing a `.md` or `.txt` note that quotes a command between
  backticks. A refused script now names the protected file it saw.
- **A render no longer waits forever on a stuck FFmpeg.** After 60 seconds
  without progress it stops FFmpeg and fails, saying how far the video got. A
  long render that keeps advancing is not cut.
- **Loud parts of the voice are no longer clipped.** Videos made with the
  previous change may have short drops in volume in loud parts; render them
  again to fix it.
- **Rendering avoids a hang in FFmpeg 9.1**, where encoding the audio could run
  forever when sound started after a silence. With FFmpeg 9.1 the audio is now
  encoded at an average bitrate (`-aac_rc abr`); older FFmpeg uses its default
  AAC coder.
- **What agents ask and draw:** the networks are yours to name, you approve once,
  with video, post texts and blind review together, and recording has one
  instruction with the full path. Drawings fill the frame and keep their subject
  clear of the text, and the blind review asks whether each picture shows what
  is said.
- **A session opened in a clone of ShortForge is guarded in Claude Code and
  Codex.** The repository now carries their hook files; before, nothing stopped a
  command there. Codex still asks you to approve them.
- **Captions over your own recording** enter after the pause at each punctuation
  mark, not by their length alone; `check` names the scenes still estimated.
- A pause left out that competes with a scene change, and is not clearly shorter,
  now makes every change an estimate.
- **Scene changes of your own recording** follow its long pauses, one per change.
  When the pauses do not show them, `check` now says so for every change, not only
  where no pause was near. Render again to use it.
- **Pictures are drawn almost full screen**, never cropped, instead of in a small
  box; text over a picture gets a dark plate. A video already made keeps its
  look and its approval until you render it again.

## 2026-12-18

- Agents now create the channel for someone who only has an idea, ask what is
  missing in one message and ask before installing or spending. The channel
  profile gains **Networks** and **Voice**. Existing projects keep their files:
  `init` never overwrites them.

- **`shortforge approve` needs a passing blind QA of that video.** It refuses when
  `work/<id>/qa-report.json` is missing, failed, or about another video. Run the
  blind QA, then approve. Videos already approved stay approved.
  It warns when the report says the review was not blind, and names what is
  wrong in a report it cannot use.

## 2026-12-12

- **Incompatible JSON packet:** `shortforge publish-plan <id> --assist <network>
  --json` no longer has `blindQa`. Read `qa.verdict` and `qa.blind` (`true`,
  `false`, or `null` when the report does not say) instead.
- Approval now defaults to networks in the publish plan or idea. Supply
  `--platforms` if neither names a network.
- Publish packets distinguish the QA verdict from the reviewer's declaration
  of a blind review. Older reports can leave the review context unspecified.

## 2026-12-11

- **Approvals made with a seal are no longer valid.** `approval.json` now records the
  sha1 and sha256 of the video instead of a seal. Run `shortforge approve <id> --by <name>`
  again for every item that was approved before; `check` fails until you do.
- `shortforge approve` prints the networks it approved. Without `--platforms` that is all four.
- `shortforge audit` compares the sha1 of the approval as well as the sha256.
- The hook refuses typing a protected file into another terminal
  (`tmux send-keys`, `orca terminal send`, `screen -X stuff`, `wezterm cli send-text`, `zellij action write-chars`).
- The hook no longer stops commands that only read `approval.json`, the policy or an actions log  (`cat`, `Get-Content`, `grep`...), also when typed into another terminal. Writing is still refused.
- The same rule now covers the other ways to run a command in another terminal: `tmux run-shell`, `new-window`, `new-session`, `split-window`, `screen -dmS`, `kitty @ launch`, `wezterm cli spawn`, `zellij run` and `orca terminal create`/`split`.
- The hook also judges `tmux set-buffer`, `load-buffer` and `paste-buffer` like `send-keys`, and refuses editors (`vim`, `nano`, `emacs`, `code`, `notepad`...) opened on `approval.json`, the policy or an actions log, in this shell and in another terminal alike.
- The hook lets read-only editor modes (`view`, `rview`, `vim -R`) open `approval.json`, the policy and actions logs, and now also refuses `vimdiff`, `emacsclient`, `sudoedit`, `cursor` and `windsurf` on them. A read-only editor that runs commands (`-c`, `+cmd`, `--cmd`, `-s`, `-S`, `-es`) is judged as a normal editor.
- The hook judges the ex commands an editor is told to run (`-c`, `--cmd`, `+cmd`): `vim -c 'w! channel/policy.yaml' README.md` is refused. With `-R`, `-w`, `-W`, `-V`, `-i` and `--remote-send` are judged as a normal editor, and `view +5` (go to a line) passes.
