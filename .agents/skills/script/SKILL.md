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
   the question of the title. It comes in about 3 s or more before the end, so name it
   that early, and sits beside the real object the photo shows or marks it, never
   hiding it.
3. One idea per scene. About 2.5 spoken words per second; the total should match
   `targetSeconds`.
4. Put fact ids in `facts` on every scene that states one. Unverified facts stay
   out; if one is essential, word it as unconfirmed and set `hedged: true`.
5. `onScreen` is short enough to read at a glance. `visual` describes material that
   is original or freely licensed.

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
  its narration opens with, in the same order, so the title takes the place of those
  captions. No other scene has an `onScreen`
  title (so no card after the hook): there the emphasis is the captions'
  highlighted word.
- **Number:** leave `at` out of its layer, to follow the voice, and give it a
  sentence of its own. If `render` warns
  that it does not know which words say it, copy them into its `says`. If the figure is an
  estimate, its `label` says so: the "about" the voice says may not show in the
  captions.
- **Highlight:** leave `highlight` out when it would shrink a long title, leave one
  word alone on a line, or color a word against its meaning ("hot" in light blue).
- **Full screen is the usual framing:** `"fit": "fill"` (write it: the default is
  `whole`), with `center` on what matters. Use `whole`, a band with the entire
  picture over a blurred copy, only when it must be seen entire, as large as
  it can be: `crop` away the sides or edges that show nothing.
- **Do not crop a 1080p clip to fill the screen:** the render refuses less than
  960 px of height. Move `center` instead.
- **Slow motion:** `speed` 0.5 at the slowest, or repeated frames show as jumps.

**With shorts-engine, every scene has a real picture,** unless the channel profile
asks for no photos: free, credited, filling the screen. Take the first there is: a
real clip, a real photo, a real one of something related that does not mislead, and
only then a drawing as the whole scene. A search that fails because the site is busy
is waited out and repeated, then tried at another source. To explain what cannot be
seen (molecules), keep the picture behind or beside and draw on it, large and with few
things; if the picture says it, draw nothing. No two scenes in a row look alike, and
what is compared differs before any label is read. Before the render, list for the
person the scenes without a real picture, which and why; more than one needs their
yes (a channel asking for no photos needs none). Use their images only with rights or
permission on record.

- **Each drawing shows a change a phone viewer sees without reading a word.** Two
  equal boxes where one grows a little show nothing. When the real difference is
  small, show it another way (the level that rises, what is left over) or draw it
  bigger and write "not to scale" in the drawing. Never change a figure.
- **Do not repeat one card.** The same dark panel in the same place over every photo
  reads as one scene. Vary, inside the scene's place (below): the panel's shape and
  size or no panel at all (outlined shapes straight on the picture), what is drawn
  (arrows, a level, counted pieces), and which scenes show the picture alone.

Layers show one after another, never one over another, so **compose the
drawing and the picture into one file**, and that file is the layer:

- **A clip drawn frame by frame** (1080x1920, 30 fps, at least its scene's length):
  use this, as all keeps moving. Draw it, or a step, with FFmpeg and, nothing to
  install, `createRequire('<shortforge>/cli/index.mjs')('@napi-rs/canvas')`.
- **Pictures in steps**, if a step comes at least every 3 s: two or three
  `image` layers, each the one before plus what the voice says then, on the same
  base or a closer cut of it, each after the first with `at` (`"at": "@push"`).

Either way a thing comes in at the word that names it, what was there stays put (a mark, on its object),
and the drawing keeps to its scene's place (below), even moving; nothing finds it
inside a picture, so give that box as `protect` and look at frames.

Before the first render, look at a still of each scene's file, its drawing at its
fullest, and redo one a third empty (see `blind-qa`, question 7) or crudely cut out.

For a clip's word times, render once with the photos alone, `"captions": {"words": 1}`
beside `scenes` and no `text`, `number` or `label` layer, whose words get no caption.
In `out/composition.json`, a caption's `start` less its scene's, divided by 30, is the
second of the clip where the word comes in (`end` gives the length). Then undo both.

ND forbids drawing on a picture and SA puts the file, maybe the video, under its
license: tell the person or pick another; `check` notes neither.

In steps, use seconds (`end-1`) only for one no word names; with your own recording
`@word` is estimated, so look at each cut. Only the last may `move`, only `in` (each
picture starts its `move` anew), and none takes a `transition`. On
`ORDEN_SIN_VERIFICAR` (`produce-video`, step 6), check each thing came in at its word.

A drawing with no picture under it is a whole scene, 1080x1920, with a background to
the edges (sea, floor, wall), not one object on a flat color. Keep on-screen text to
two lines. With the built-in engine it goes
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
per second on screen (speed 2 for 5 seconds: 840 by 820 becomes 760 by
740, and 840 by 500 becomes 760 by 450).
With a number the subject starts lower: at y=710, or at y=805 with a line of text
below the number; with a unit such as kg, at y=790 or y=910. Two lines leave
little or no room: use one line, or none, when the picture matters.

With shorts-engine, a photo or a clip with `"fit": "fill"` takes `protect` too, the
part that must be seen: the engine places it clear of the texts, or refuses it. With
`whole`, the default, leave `protect` out: with it a low picture stays in the middle,
where captions can cross its edge and be refused. Move captions (`captions.position`)
only for a reason.
With shorts-engine, no picture or drawing stays still for more than 3 s while the voice
speaks: change to another picture, clip or step, or give a photo `move`, which needs
`fill`. `check` notes the ones it can time, all of them only after a render, and the
channel may set another limit (`check.stillSeconds`).

With shorts-engine (the built-in engine has no clips or `move`, and shows one image a
scene):

- **The first picture moves from the first frame,** title and all: a clip that moves from
  its start, or a photo with `move`. In steps only the last may `move`, so open them with
  a clip drawn frame by frame.
- **A scene over about 4 s changes its picture or framing about halfway,** not only its
  drawing: another `image` or `clip` layer, or that change inside a drawn clip. A closer
  `crop` of a photo counts, if it keeps 540 × 960 pixels (more with `move`); for a 1080p
  clip, take another `start` or `center`. Cut only the picture: a drawing composed in
  stays in its place; a mark follows its object.

These 4 s, and the 3 s of the answer (step 2), are starting points to change with the
video: not measured rules, and not the limit on stillness above.

- **Draw.** With the built-in engine, use `background`, `text` and `caption`. A
  scene with no image or space layer (`stars`, `nebula`, `planet`, `orbit`, `logo`) also gets the orbit motif and a progress bar.
- **Find an image.** Search Wikimedia Commons (below), NASA or an open collection, or
  ask the researcher. On the file page verify the author and that the license allows the
  planned use and edits. Never infer rights from the host or search results.
- **Look before choosing.** Per scene, compare several candidates' previews
  (AGENTS.md rule 11; Commons gives a clip's frame with `viurlparam=1920px-seek=5`)
  and drop the pixelated, dark, blurred or off the sentence. A thumbnail hides a bad file: judge sharpness where the part the frame will show is at least 960 px tall.
  Then show one contact sheet, a numbered picture per scene, cut as the frame cuts it,
  **with its drawing on it**, alike in light and color, with a line per number: file
  name, size, source, license. A photo that is good alone can swallow the drawing.
  Not drawn yet: put on the preview a few plain shapes in the drawing's colors, at the
  size and place it will have (the table above, scaled to the preview).
  Choose again what they refuse. Download no full file before their yes; after it, look
  at the real file before drawing on it.
  Save the image under `work/<id>/assets/` and append `.license.json` to its
  full filename. In that JSON record `license`, `source` (the file page),
  `author`, `licenseUrl`, the file's `title` and, under `changes`, any edit
  such as cropping or the drawing. For required attribution put a short credit, author or
  title and license (`Demo Herbarium, CC BY 4.0`), in the scene's `note` in
  `script.json` and add a `note` layer. It is one line: links and edit notices go in
  the video description (see `<shortforge>/docs/render-plan.md`).
  If the short credit cannot fit, the terms require more on screen, the
  file is unavailable or rights are uncertain, take another; when none is left,
  draw the scene and continue without asking for files (shorts-engine: the yes above applies).

### Searching Wikimedia Commons

One request at a time, never in parallel, and few that bring much: one search returns
the files with their size, preview and license. Name the tool in the User-Agent, with
its public repository and nothing about the person (no name, email or channel).

```sh
curl -sS -i -G https://commons.wikimedia.org/w/api.php -A "ShortForgeBot/0.1 (https://github.com/federicoomartinok/shortforge)" -d action=query -d format=json -d formatversion=2 -d maxlag=5 -d generator=search -d gsrnamespace=6 -d gsrlimit=10 --data-urlencode "gsrsearch=iceberg filetype:bitmap" -d prop=imageinfo --data-urlencode "iiprop=url|size|mime|extmetadata" -d iiurlwidth=330 --data-urlencode "iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist"
```

(In PowerShell, `curl.exe`. `filetype:video` finds clips.)

- **A 200 can be an error:** an `error` object in the body and a `mediawiki-api-error`
  header, such as `cirrussearch-too-busy-error`, `maxlag` or `ratelimited`. It is not
  an empty result.
- **After that, or a 429 or 503:** wait what `Retry-After` says; without it, at least 5
  seconds, and longer each time (exponential back-off). After a request that took over
  a second, wait 5 before the next.
- **If it keeps refusing,** use NASA or another open collection, and come back later.
  Do not insist.
- **Download only the chosen files,** one at a time: the original, or a standard width
  the site serves (330, 500, 960, 1280, 1920, 3840 px), asked with `iiurlwidth` and
  taken from the `thumburl` it returns. A width you write into an address yourself can
  be refused.

The rules are the site's and change:
[etiquette](https://www.mediawiki.org/wiki/API:Etiquette),
[User-Agent](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy),
[rate limits](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits),
[robot policy](https://wikitech.wikimedia.org/wiki/Robot_policy),
[maxlag](https://www.mediawiki.org/wiki/Manual:Maxlag_parameter),
[thumbnail sizes](https://www.mediawiki.org/wiki/Common_thumbnail_sizes).

Write `work/<id>/render-plan.json` with matching script scene IDs. Use paths
relative to the project root. For a new plan use positive placeholder seconds.
Render replaces timing from the voice and keeps your layers. Preserve existing
voice settings when revising a plan.

**The built-in engine's example** (shorts-engine: `tall-tree`):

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
