# Changelog

## 2026-12-31

- **Claude Code's deny rules cover more ways to lose work.** They now also stop
  `git checkout` of a dot with options or a name before it (`git checkout -q .`,
  `git checkout HEAD .`), and `checkout .`, `restore`, `stash drop`, `stash clear` and a
  forced `push` after `git -C <folder>`. No rule was removed. In a channel you already
  have, run `shortforge sync --tool claude` again to get them. A `git -C <folder> commit
  -m` with the word "restore" inside its message is now refused, as one with "clean"
  already was: put the message in a file and use `-F`.
- **The script guide covers how a video opens, long scenes and the ending.** With
  shorts-engine the first picture moves from the first frame, and a scene over about 4
  seconds changes its picture or framing about halfway. The answer comes in about 3
  seconds or more before the end, without hiding the real object in the photo. The 4 and
  the 3 are starting points, not limits of `check`. Blind QA fails a drawing that hides
  the real thing its photo is there to show.
- **Three messages of `check` about shorts-engine plans.** A clip that is cut short, with
  its header whole and its pictures not, is named in one line that says its picture could
  not be read, instead of the path of FFmpeg and advice about the installation. When
  FFmpeg itself does not work, that advice stays, without the path. An HDR clip (BT.2020,
  PQ or HLG) is an error before the render, with the advice `render` gives. A title over a
  `protect` region says to shorten `onScreen`, use a smaller region or another image, not
  to move it. It is still a note, and now says it depends on which captions the voice puts
  on screen with the title, and with a `move` or more pictures on the length of the scene
  too. It is said even when captions cover the same region.

## 2026-12-30

- **The built-in engine draws many small planets much faster.** A planet under 24 pixels of
  radius is drawn without blur: without the camera that changed no more than 3 levels of
  255 (4 at 1 pixel), and with the camera's 5 % a few color values of some planets changed
  by up to 14. One entirely outside the frame is not drawn. A scene with 3782 small planets
  went from about 6 to 0.3 seconds a frame on the same machine. Larger planets come out as
  before, and a bad color still fails on the first frame.

## 2026-12-29

- **`check` notes a picture that stays still for too long.** A video could keep one drawing
  still for 3.8 seconds with no warning, since `check` only noted a whole scene. With
  shorts-engine it now names the scene, the file, the field of the plan and the seconds of
  every picture without `move`, and of every last frame `freeze` holds, past 3 seconds, or
  past `check.stillSeconds` in `shortforge.config.yaml`. Before the first render it only
  says what two `at` of the plan fix. It is a note: nothing is refused. What moves or stops
  inside a clip is not looked at.
- **`check` no longer passes a plan `render` refuses over a `highlight` or a missing file.**
  A `highlight` without the punctuation of its word ("float" for "float?"), or a file not
  there yet, made `check` skip the whole plan and report 0 errors. Now the first is an
  error that says what to write, the second a note, and the rest of the plan is checked.
  A clip that cannot be read is an error that names it, and neither it nor missing music
  with settings hides the rest of the plan.
  It also refuses pictures and clips that are too small or unreadable, a `crop` outside
  the picture, characters the font lacks and colors that cannot be read, and says which
  margin a region passes. `render` stops suggesting another engine for a mistyped
  `highlight` or a region. No limit changes.
- **The guide says how to search Wikimedia Commons** within the site's rules, asks every
  drawing to show a change seen without reading, against repeating one card, and to see
  each drawing on its photo in the contact sheet. Only text changes.
- **shorts-engine 0.4.0.** It checks a video with clips much sooner: the render of a 31 s
  video of six clips went from 122 to 192 s on 0.3.0 to 54 to 67 s, with the same frames
  and sound. A highlighted title that came out small is now drawn larger, so a plan taken
  before can be refused where it now reaches a protected region or the edge of a picture.
  No new setting or error code.
- **The guide looks before it chooses a picture.** The agent compares previews of several
  candidates for each scene and shows the person one numbered contact sheet; AGENTS.md
  rule 11 now lets it fetch previews from the source's own preview service before
  the yes, only to choose. It looks at a still of each scene before the first render, and
  the blind review fails a third of the frame left empty or a crude cutout in a video with
  photos. Only text changes: no check or engine.

- **`check` says what shorts-engine would refuse in an anchor or a region.** A plan could
  pass `check` and then be refused by `render`: `"at": "@90"`, which needs `@'90'`, or a
  `protect` less than a pixel past a margin. For a video not rendered yet, `check` now asks
  the engine's own check stage and names the scene, the field of `render-plan.json` and,
  when there is a simple one, what to write. A text over a region, and a region outside the
  margins in a picture with `move`, are only notes, as they depend on the real voice. It
  makes no video and asks about each clip as a blank picture of its size. The errors of
  `render` name that field too. No limit changes.
- **The docs give the real size of a credit.** With shorts-engine a `note` is 28 px of
  1920, small on purpose; the minimum of 2% of the frame height is the built-in engine's.
- **The guide closes some easy ways out.** With shorts-engine every scene now needs a
  real picture, taken in a set order; a search on a busy site is repeated, and more than
  one scene without a picture needs the person's yes. Nothing stays still for more than
  3 s while the voice speaks. The blind review fails a picture that contradicts the words
  and says where it would swipe away. Before recording, a fresh agent checks the sources
  and each script line. Only text changes: no check or engine.

- **The guide puts a real picture under the scenes.** With shorts-engine the `script`
  skill now asks for a free photo or clip under every scene it can, with a drawing on it
  only for what cannot be seen, composed into one file as a clip or as pictures in steps;
  this replaces drawings in steps over a plain background. It also says where the word
  times come from, what the file's license record keeps, which licenses get in the way
  and what to do with no free image of the subject. Only text changes: no check, engine
  or review question.

## 2026-12-28

- **The channel questions suggest photos too.** For the style of images,
  `produce-video` now suggests what the `script` skill already says: a real, licensed
  photo or clip of what exists and a drawing for what cannot be seen, with photos left
  out only if the person asks. Saying yes to it allows no download.
- **The guide asks for videos that move and fill the screen.** The `script` skill now
  says to show what can be photographed with a real, licensed photo or clip and to keep
  drawings for what cannot be seen; to build a drawing that explains in two or three
  steps, each entering at the word it adds, with a `move` only on the last one; to fill
  840 by 820 pixels with it (840 by 500 under the title), less what a zoom takes; to leave `highlight`
  out when it leaves a word alone or contradicts it; and to close on the answer to the
  title. It and the voice guide now give one same rule for the pauses of a recording.
  The `tall-tree` example highlights "starts tiny", so no word is left alone. Only
  text and that example change: no check, engine or review question.
- **A video made with tones can no longer be approved as if it had a voice.** The voice
  of the `tall-tree` example is only tones, but `check`, `approve` and `schedule run`
  took it for a real one, and so did any channel that copied `tts/tones.mjs`. That
  module now declares it (`export const standIn = 'tones'`), the video and its audio
  files keep it, with both engines, and `check` calls the video a demonstration and
  says what to do. Videos with a voice keep passing, with their approval, and a voice
  module that declares nothing is still a real voice. If you copied `tones.mjs` before,
  add that line to your copy and render again: a video of tones made before cannot be
  told from one with a voice, so it is not marked.
- **The `tall-tree` example shows which seed is which, and in time.** Each seed now has
  its name, "Redwood" and "Tomato", drawn in the picture, with one seed above the other
  so both names are centered. The seeds come in with the caption "from a seed" instead
  of at the word "seed", so that caption is no longer read over the tree.
- **A caption over a thing that is still recognized no longer fails the blind
  review**, whether that thing fills the frame or not. Covering any part of the main
  thing used to be a blocking "no", so a video whose subject fills the frame could
  never pass: the captions always fall on it. It still blocks when a text or its
  plate covers a face, a number or diagram that is part of the picture, a sign or
  label, other text, or the part needed to recognize what is shown. Over anything
  else that can still be told apart, it is now a remark.
- **The drawings of the `tall-tree` example are centered.** shorts-engine 0.3.0 puts the
  texts on the middle of the frame, and the main tree was 70 pixels to the left of it and
  the pair of seeds 39. Both are now on it, and `center` and `protect` in the example's
  `render-plan.json` follow, so the zoom does not move them off it.
- **The blind review can see off-center texts.** The contact sheet no longer outlines
  the safe area, which was off center itself: it has a dashed line where the middle of
  the texts goes (the middle of the frame with the usual margins) and a light shade
  over what the platforms cover. Three new questions, one answer per frame: are the
  texts centered, does any cross the edge of a picture, is there more than one large
  text? A "no" stops a video made with shorts-engine and is a note with the built-in
  engine. With shorts-engine, two large texts at once is also only a note when `check`
  measured the composition of the video and found no error; a card with the captions
  of its scene counts as one. Videos already rendered keep their sheet, their review and their approval; a
  new render writes `out/sheet.json` and asks for the answers. The reviewer gets the
  sheet in pages of four frames, so none is shrunk when read, and `check` and `approve`
  say one line for each question with a "no", with the frames. They also say when a
  video still to be approved has no `out/sheet.json`, so nothing about centering is
  asked; a video already approved or published is never stopped by its sheet.
- **The Spanish README says what the English one does** about the first frame, shown
  when you ask for several videos, and about `auto`, the exception to "until you say OK".

## 2026-12-27

- **shorts-engine is now 0.3.0:** run `npm ci` in the ShortForge folder. The next
  render of a video can look or sound different:
  - Texts go on the middle of the frame, with more room between a number or a card and
    its other texts. A picture lower than the frame goes above the captions, together
    with the title or the number, unless the scene has `protect`.
  - A number comes in when the voice says it and leaves when the voice goes on, so it
    no longer needs `at`. A title with the whole sentence being said stays until the
    voice ends it, up to 4 seconds.
  - Music comes in over 0.3 seconds, and a song that repeats skips its own fade-out
    until the last time.
- **A plan that rendered before can now be refused, with shorts-engine.** The message
  says what to change:
  - `TEXTO_SOBRE_BORDE`: a text is across the edge of a picture lower than the frame, or
    less than 30 pixels from it. It also says when `protect` is what keeps the picture there.
  - `SOLAPE`: with captions moved up, they and the title or the number no longer both fit.
  - `TEXTO_DESBORDA`, `BLOQUE_NO_ENTRA` or `REGION_TAPADA`: a text now has less width when the
    side margins are not equal, as with the usual ones (60 and 180), and it can cover a
    `protect` part. So this can happen in any channel. The texts of a card or a number also
    take more height.
  - `CLIP_CORTO`: a shot needs one frame more than its clip has.
  - `RITMOS_DISTINTOS` or `CORTES_DUDOSOS`: a single recording of the whole script, when
    it says numbers.
- **New warnings, with shorts-engine:** `MUSICA_REPITE_MUCHO`, when the same part of the
  music comes back in less than 4 seconds, with the seconds of music it needs; and
  `NUMERO_CON_SUBTITULOS`, when the voice goes on before the number can be read. And
  `IMAGEN_ORDEN` on a still picture that enters with `punch` says to give it `move`.
- **Some numbers cannot count up yet:** with `countUp`, a few such as 2000 are refused
  with `TEXTO_DESBORDA` although there is room. Take `countUp` out for that video.

## 2026-12-25

- **`check` looks at how each frame is put together, with shorts-engine:** texts off
  the middle, over the edge of a picture or too close, and two large texts at once
  now fail, with the scene, the second, the measure and the limit. It also finds each
  text in the finished video. It needs shorts-engine 0.3.0, which reports where things
  are: a video made with an older one has to be rendered again to be approved. One already
  approved or published stays as it is
  ([how each frame is put together](getting-started.md#how-each-frame-is-put-together)).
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
