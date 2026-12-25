---
name: blind-qa
description: Review a rendered video from its contact sheet and cover without having seen the script. Use after rendering and before asking the human for approval.
license: Apache-2.0
metadata:
  step: blind-qa
---

# Blind QA

**Why blind:** a reviewer who read the script fills the gaps from it. You must
see only what a viewer sees.

## Preparing (the caller, not the reviewer)

Run `shortforge qa-prep <id>`. It builds `work/<id>/qa-input/` with
`sheet.jpg`, `cover.jpg` and `video.json`. Start a reviewer with a fresh context
and tell it only that folder's path: no topic, no title, no hints.

If you have already seen the script and cannot start a fresh reviewer, say that
the review is not blind and set `blind` to `false` in the report. Set it to
`true` only if you saw just the QA input in a fresh context.

## Reviewing

Read only the files in `qa-input/`. Never play the video. The dashed rectangle on
the sheet marks the safe area; it is not part of the video. Read numbers as they are
written in the `language` of `video.json`: in Spanish, 1.025 is one thousand and
twenty-five.

Answer yes or no, with evidence (frame number and what you see):

1. Is the topic clear from the first frame?
2. Is all text inside the safe area?
3. Do captions and on-screen text, with their dark plates, leave clear the main
   thing in each picture (the face, the object or the figure being talked about)
   and other text? Covering any of it is a blocking "no" with `unit: "render"`,
   never a minor remark.
4. Is all text complete, with no broken accents or characters?
5. Can each text be read in the time it is shown (frame times are labelled)?
6. After the last frame, can you say in one sentence what you learned?
7. Does each picture show what its caption says? The things it names, and the
   relation it explains (which one of several, which is bigger), must be visible,
   and a large number must carry its unit. Give the frame, the words and what is
   drawn; a "no" is blocking, with `unit: "render"`.

List every factual claim you saw in `claimsSeen`.

Return exactly this shape (`schemas/qa-report.schema.json` allows no other
fields), copying `id`, `video` and `videoSha256` from `video.json`:

```json
{
  "id": "...", "video": "out/video.mp4", "videoSha256": "...",
  "blind": true,
  "verdict": "pass",
  "checks": [
    { "question": "...", "answer": "yes", "evidence": "Frame 1: ...", "blocking": true },
    { "question": "...", "answer": "no", "evidence": "Frame 4: ...", "blocking": true, "unit": "text" }
  ],
  "claimsSeen": ["..."]
}
```

`answer` is `yes`, `no` or `not-applicable`. Any blocking "no" means
`verdict: "fail"`, and names the `unit` to redo: `script` (words or claims),
`voice` (narration), `render` (layout, images, timing) or `text` (on-screen text,
captions). The caller redoes only that unit. Put minor remarks in a check with `blocking: false`.
Report problems; do not fix them.

## Facts (the caller)

Save the report as `work/<id>/qa-report.json`. Then check every item in
`claimsSeen` against the verified facts in `research.json`. A claim with no
verified fact fails the video: add a check to the report with `answer: "no"`,
`blocking: true`, `unit: "script"` and the claim as evidence, and set
`verdict: "fail"`, so `shortforge check` accepts the report and the script is
what goes back.
