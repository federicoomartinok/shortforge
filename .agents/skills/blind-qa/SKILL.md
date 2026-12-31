---
name: blind-qa
description: Review a rendered video from its contact sheet and cover without having seen the script. Use after rendering and before asking the human for approval.
license: Apache-2.0
metadata:
  step: blind-qa
---

# Blind QA

**Why blind:** a reviewer who read the script fills the gaps from it.

## Preparing (the caller, not the reviewer)

Run `shortforge qa-prep <id>`, which builds `work/<id>/qa-input/`. Start a
reviewer with a fresh context and tell it only that folder's path: no topic, no
title, no hints.

Set `blind` to `true` only if you saw just the QA input in a fresh context;
otherwise set it to `false` and say the review is not blind.

## Reviewing

Read only the files in `qa-input/`. Open every page in `sheetPages` of
`video.json`, in order, one by one: frames are numbered across pages. Never
play the video. The marks on the sheet are not part of the video (`sheetMarks` in
`video.json`): a dashed line down each frame where the middle of the texts goes, and a
darker band over what the apps of the platforms cover. Read numbers in the `language`
of `video.json`: in Spanish, 1.025 is one thousand and twenty-five.

Answer yes or no, with evidence (frame and what you see):

1. Is the topic clear from the first frame?
2. Is all text out of the shaded parts?
3. Do captions and on-screen text, with their dark plates, leave clear what each
   picture is showing? It is a blocking "no" with `unit: "render"`, never a minor
   remark, when a text or its plate covers any of these: a face; a number or a
   diagram that is part of the picture; a sign or a label; other text; or the part
   needed to recognize what is shown. Over anything else, still recognizable, it is
   not "no": note it in a check of its own with `blocking: false`.
4. Is all text complete, with no broken accents or characters?
5. Can each text be read in the time it is shown (frame times are labelled)?
6. After the last frame, can you say in one sentence what you learned?
7. Does each picture show what its caption says? The things it names, and the
   relation it explains (which one of several, which is bigger), must be visible,
   and a large number must carry its unit. Give the frame, the words and what is
   drawn; a "no" is blocking, with `unit: "render"`. A drawing or picture that
   contradicts the words in quantity, size or comparison is such a "no", never minor,
   even labelled "illustration": nine tenths hidden drawn as three quarters;
   "same size but lighter" with nothing shown lighter. So is, in a video with photos,
   a drawing that hides the real thing its photo is there to show, a crude cutout or a
   third of the frame empty (plain background with nothing in it; sky, sea, captions,
   covered zones and a drawn scene's background do not count).
8. In which second would you swipe away, and why? One check with `blocking: false`:
   `yes` if you would watch to the end, else `no`, with the second and why.

Then three questions about each frame. Their
checks carry an `id` and `frames`: one `yes`, `no` or `not-applicable` for each
frame of the sheet, in order, as many as `sheetFrames` in `video.json`.
`not-applicable` is only for a frame with no text at all: with no picture, no
text touches one, so `edges` is `yes`.

- `centered`: Is the middle of every text on the center line, the text reaching as
  far to one side of it as to the other? Judge the text, not the darker plate
  behind it. A small credit counts too. A number can count up: if the same number,
  with the same label, shows another value in a later frame, judge only its last
  value and answer for the other texts of the frames before.
- `edges`: Is every text wholly inside or wholly outside each picture, neither
  touching nor crossing its edge? A blurred copy around a picture is not the picture.
- `one-large-text`: Is there at most one large text at a time? A title, a large
  number with its label, and a caption are each one. A card, a large
  text on a plain background with no picture, counts as one with the captions of
  its scene.

`answer` is `no` when any frame is; name those frames in `evidence` and give the
`unit` to redo (`render` or `text`). Give these three `"blocking": false` and leave
them out of your `verdict`: ShortForge decides what a "no" there stops. With no
`sheetFrames` in `video.json` the sheet has no center line: leave these three out,
and say so in the evidence of question 2.

List every factual claim seen in `claimsSeen`.

Return exactly this shape (`schemas/qa-report.schema.json` allows no other
fields), copying `id`, `video` and `videoSha256` from `video.json`:

```json
{
  "id": "...", "video": "out/video.mp4", "videoSha256": "...",
  "blind": true,
  "verdict": "pass",
  "checks": [
    { "question": "...", "answer": "yes", "evidence": "Frame 1: ...", "blocking": true },
    { "question": "...", "answer": "no", "evidence": "Frame 4: ...", "blocking": true, "unit": "text" },
    { "id": "centered", "question": "...", "answer": "yes", "frames": ["yes", "yes", "yes"], "evidence": "Frames 1-3: ...", "blocking": false },
    { "id": "edges", "question": "...", "answer": "no", "frames": ["yes", "no", "yes"], "evidence": "Frame 2: ...", "blocking": false, "unit": "render" },
    { "id": "one-large-text", "question": "...", "answer": "no", "frames": ["no", "yes", "yes"], "evidence": "Frame 1: ...", "blocking": false, "unit": "text" }
  ],
  "claimsSeen": ["..."]
}
```

Any blocking "no" means
`verdict: "fail"`, and names the `unit` to redo: `script` (words or claims),
`voice` (narration), `render` (layout, images, timing) or `text` (on-screen text,
captions). Put minor remarks in a check with `blocking: false`.
Report problems; do not fix them.

## Facts (the caller)

Save the report as `work/<id>/qa-report.json`. Then check every item in
`claimsSeen` against the verified facts in `research.json`. A claim with no
verified fact fails the video: add a check to the report with `answer: "no"`,
`blocking: true`, `unit: "script"` and the claim as evidence, and set
`verdict: "fail"`.
