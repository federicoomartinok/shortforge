---
name: script
description: Write a scene-by-scene script for a short vertical video from verified research and the channel profile. Use once research.json exists.
license: Apache-2.0
metadata:
  step: scripted
---

# Script

**Goal:** `work/<id>/script.json`, valid against `schemas/script.schema.json`.

1. Read `channel/profile.md`, `idea.json` and `research.json`. Nothing else is a
   source of facts.
2. Open with the payoff or the question, in 12 words or fewer. Viewers leave in
   the first seconds. Close by answering it: the last picture shows the answer to
   the question of the title.
3. One idea per scene. About 2.5 spoken words per second; the total should match
   `targetSeconds`. Do not set timing: it comes from the voice at render time.
4. Put fact ids in `facts` on every scene that states one. Unverified facts stay
   out; if one is essential, word it as unconfirmed and set `hedged: true`.
5. `onScreen` is short enough to read at a glance; with shorts-engine it goes in
   the hook alone (below). `visual` describes material that is original or freely
   licensed.

## Prepare visuals before rendering

Every scene shows something that relates to what it says: an image, a drawing,
or text and graphics that add something. The engine's orbit motif does not count,
unless orbits are the topic.

The picture shows what the sentence says and the relation it explains: every
thing it names; when it is about one of several, that one highlighted (one heart
of three); what is compared, side by side. A large number on screen always
carries its unit. So each sentence names something a picture can show: an abstract
one, such as "it is not light", fails the blind review.

Choose the engine first; the plan keeps it:

- **shorts-engine**, for photos, clips, music or a large number, always with a real
  voice, and whenever the channel has its own look (`style` in
  `shortforge.config.yaml`: font, colors), which the built-in engine ignores:
  `shortforge render <id> --engine shorts-engine`. Start from
  `<shortforge>/examples/demo-channel/work/tall-tree/render-plan.json` and the
  `script.json` beside it. It has no space layers and no `color`.
- **The built-in engine**, the default, for silent drafts, flat backgrounds with
  `color` and space layers.

What each layer takes is in `<shortforge>/docs/render-plan.md`.

With shorts-engine, aim at one large text at a time:

- **Title:** `onScreen` goes in the first scene only, the hook, and says the words
  the voice says then: the ones its narration opens with, in the same order, so
  the title takes the place of those captions. No other scene has an `onScreen`
  title (so no card after the hook, as a card needs one): the emphasis there is
  the highlighted word of the captions.
- **Number:** it comes in when the voice says it and leaves when the voice goes on:
  leave `at` out of its layer, and give it a sentence of its own. If `render` warns
  that it does not know which words say it, copy them into its `says`. If the figure is an
  estimate, its `label` says so: the "about" the voice says may not show in the
  captions.
- **Highlight:** `highlight` puts its words on lines of their own, so a title that
  is one long sentence usually comes out much smaller. Leave it out when it would
  leave one word alone on a line, or give a word a color that contradicts it
  ("hot" in light blue).
- **Full screen is the usual framing:** `"fit": "fill"` (write it: the default is
  `whole`), with `center` on what matters. Use `whole`, a band with the entire
  picture over a blurred copy, only when it has to be seen entire, and then as
  large as it can be: `crop` away the sides or edges that show nothing.
- **Do not crop a 1080p clip to fill the screen:** what is used must be at least
  960 px tall, and a clip 1080 px tall can lose hardly any of that, so the render
  refuses it. Move `center` instead.
- **Slow motion:** `speed` 0.5 at the slowest. Below that the repeated frames show
  as jumps.

**With shorts-engine, put a real base under every scene you can,** unless the channel
profile asks for no photos: a free, credited photo or clip that fills the screen. Draw
on it, large and with few things, only to explain what cannot be seen; if the picture
says it, draw nothing. No two pictures in a row look alike, and what is compared differs
before any label is read. With no free image of the subject, take a real one of something related
that does not mislead, or else let the drawing be the whole scene. Never require
the human to supply images, and use theirs only with rights or permission on record.

The engine shows layers one after another, never one over another, so **compose the
drawing and the picture into one file**, and that file is the layer:

- **A clip drawn frame by frame** (1080x1920, 30 fps, as long as its scene or more):
  use this, as all keeps moving. Draw it, or a step, with FFmpeg and, nothing to
  install, `createRequire('<shortforge>/cli/index.mjs')('@napi-rs/canvas')`.
- **Pictures in steps**, enough when the picture may stand still: two or three
  `image` layers, each the one before plus what the voice says then, on the same
  base, each after the first with `at` (`"at": "@push"`).

Either way a thing comes in at the word that names it, what was there stays put,
and the drawing keeps to its scene's place (below), even moving; nothing finds it
inside a picture, so give that box as `protect` and look at frames.

For a clip's word times, render once with the photos alone, `"captions": {"words": 1}`
beside `scenes` and no `text`, `number` or `label` layer, whose words get no caption.
In `out/composition.json`, a caption's `start` less its scene's, divided by 30, is the
second of the clip where the word comes in (`end` gives the length). Then undo both.

The file's `.license.json` keeps the picture's `author`, `source` and `licenseUrl`,
adding the drawing to `changes`. ND forbids this and SA puts the file, maybe the
video, under its license: tell the person or pick another; `check` notes neither.

In steps, use seconds (`end-1`) only for one no word names; with your own recording
`@word` is estimated, so look at each cut. Only the last may `move`, only `in` (each
picture starts its `move` anew), and none takes a `transition`. On
`ORDEN_SIN_VERIFICAR` (too still to tell from frozen), cut frames where it says,
check each thing came in at its word, and give the person those seconds to watch (`produce-video`, step 6).

A drawing with no picture under it is a whole scene, 1080x1920, with a background to
the edges (sea, floor, wall), not one object on a flat color. Keep on-screen text to
two lines and the subject clear of the texts. With the built-in engine it goes
between y=630 and y=1180. With shorts-engine (usual margins and size) there are two places, and
**the drawing fills the one of its scene**, above captions of up to two lines:

| Scene | Place | Width by height |
|---|---|---|
| No title: every scene after the first | x 60 to 900, y 250 to 1070 | 840 by 820 |
| Under the title of the first scene | x 60 to 900, y 570 to 1070 | 840 by 500 |

The texts are centered on x=540, so a symmetrical subject spans 180 to 900. Give
the box you fill as `protect`, in fractions of the frame, the same in every step:
`render` refuses it outside the margins or under a text. A `move` of `in` grows it
around its middle, so draw it smaller: divide width and height by (1 + speed/100)
once for each second on screen (speed 2 for 5 seconds: 840 by 820 becomes 760 by
740, and 840 by 500 becomes 760 by 450).
With a number the subject starts lower: at y=710, or at y=805 with a line of text
below the number; with a unit such as kg, at y=790 or y=910. With two lines there is
little room left, or none: use one line, or none, when the picture matters.

With shorts-engine, a photo or a clip with `"fit": "fill"` takes `protect` too, the
part that must be seen: the engine places it clear of the texts, or refuses it. With
`whole`, the default, leave `protect` out: the engine then places a low picture
above the captions, and with `protect` it stays in the middle, where they can fall
across its edge and be refused. Leave the captions where the engine puts them; move
them (`captions.position`) only for a reason.
No picture stays still for more than about three seconds: change to another
picture, clip or step, or give a photo `move`, which needs `fill`.

- **Draw.** With the built-in engine, use `background`, `text` and `caption` for
  any topic. For example, show the stages of germination as a sequence of short
  labels on changing backgrounds. A scene with no image or space layer (`stars`, `nebula`,
  `planet`, `orbit`, `logo`) also gets the orbit motif and a progress bar.
- **Find an image.** Search Wikimedia Commons, NASA or an open collection
  yourself, or use the researcher's help. Open the file page and license
  terms for that exact image. Verify the author and permission for the
  planned use and edits. Download nothing until they say yes to the list of
  images, each with its file name, size, source and license (AGENTS.md rule 11). Never infer rights from the host or search results.
  Save the image under `work/<id>/assets/` and append `.license.json` to its
  full filename. In that JSON record `license`, `source` (the file page),
  `author`, `licenseUrl`, the file's `title` and, under `changes`, any edit
  such as cropping. For required attribution put a short credit, author or
  title and license (`Demo Herbarium, CC BY 4.0`), in the scene's `note` in
  `script.json` and add a `note` layer. It is one line: no links or edit
  notices there. Those go in the video description (see `<shortforge>/docs/render-plan.md`).
  If even the short credit cannot fit, the terms require more on screen, the
  file is unavailable or rights are uncertain,
  draw the scene and continue without asking for files.

Write `work/<id>/render-plan.json` with matching script scene IDs. Use paths
relative to the project root. For a new plan use positive placeholder seconds.
Render replaces timing from the voice and keeps your layers. Preserve existing
voice settings when revising a plan.

**This example is for the built-in engine**; for shorts-engine start from `tall-tree`.

```json
{
  "id": "seedling", "width": 1080, "height": 1920, "fps": 30, "voice": { "provider": "silent" },
  "scenes": [
    { "scene": "leaf", "seconds": 1, "layers": [
      { "type": "image", "asset": "work/seedling/assets/leaf.png" }, { "type": "text" }, { "type": "caption" }, { "type": "note" }
    ] },
    { "scene": "growth", "seconds": 1, "layers": [{ "type": "background" }, { "type": "text" }, { "type": "caption" }] }
  ]
}
```

**Done when:** `shortforge check` passes and reading only the narration still
makes sense.
