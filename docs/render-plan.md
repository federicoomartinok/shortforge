# Render plan layers

`work/<id>/render-plan.json` owns timing and layers. The script owns every word
and figure shown. The contract is `schemas/render-plan.schema.json`.

Space layers are drawn in the order listed. Text, captions and notes are always
on top. `x` and `y` are fractions of the frame (0.5 is the center), `radius` is
in pixels, colors are `#rrggbb`, and times are in seconds. Everything is drawn
from the plan: the same plan gives the same frames.

| Layer | What it draws | Fields (all optional) |
|---|---|---|
| `background` | Flat color | `color` |
| `stars` | Dots in three sizes, a few twinkling | `seed`, `count` |
| `nebula` | A faint distant cloud of light | `x`, `y`, `radius`, `color`, `strength` (up to 0.3) |
| `planet` | A flat illustrated planet: cloud bands, soft night side, thin atmosphere | `seed` (arranges the bands), `color`, `colors` (up to 3 band tones), `storm` (one oval spot), `period` (one turn), `x`, `y`, `radius`, `from` (`x`, `y`, `radius` to ease from), `seconds` (length of that move) |
| `orbit` | A thin path with a fine scale around a glowing star, and a dot with a trail | `x`, `y`, `radius`, `flatten`, `period` (one lap), `color` (the dot) |
| `logo` | The channel mark, drawing itself | `x`, `y`, `radius`, `color`, `seconds` |
| `camera` | A slow push in on the space layers over the whole video | `zoom` (up to 0.15) |
| `text` | The scene's `onScreen` | `size` (largest font size), `color`, `rule` (divider below), `animate` (`fade`), `delay` |
| `label` | The scene's `label`, spaced out above the text | `animate`, `delay` |
| `caption` | The scene's `narration`, in chunks | `plate` (`false` gives one clean line), `size`, `animate`, `delay` |
| `note` | The scene's `note`, a footnote at the bottom of the safe area | `animate`, `delay` |
| `number` | The scene's `number`, large. Only with [shorts-engine](#number-credit-and-pauses) | `at` |
| `image` | A licensed image, as large as fits the frame, never cropped; text over it gets a dark plate, except a `caption` with `"plate": false` | `asset` (required, with `<asset>.license.json`) |

With the built-in engine, `note` and `caption` text is never drawn smaller than 2% of
the frame height (38 px of 1920): text that does not fit at that size makes `render` ask you to shorten it, and `check`
refuses a render with smaller text. [shorts-engine](#number-credit-and-pauses) draws
the credit smaller, on purpose. `render-plan.json` has no setting for either size.

Scenes with space layers center their text on the frame, as far
as the safe area allows.

Text is drawn with the shipped font (Inter: Latin, Greek and Cyrillic). `check`
and `render` stop on a character it cannot draw, such as most emoji, and name
the scene. Writings that join their letters, such as Arabic, also get a note.

A scene without `image` or any space layer gets a simple default
motif and a progress bar. A scene does not inherit layers: repeat them, and use
`from` to move the planet between scenes. `shortforge render` keeps the layers
you wrote.

See `examples/demo-channel/work/glass-rain/render-plan.json` for a full example.

## The other engine: shorts-engine

`shortforge render <id> --engine shorts-engine` draws the video with this engine.
The plan keeps the choice as `engine`, so the next `render` and `check` follow it;
`--engine built-in` goes back. Start from `examples/demo-channel/work/tall-tree/`,
which `npm run demo:shorts` draws and renders. What it takes:

| Scene | Layers | What it draws |
|---|---|---|
| Card | `background`, `text`, optional `label`, `caption` | `onScreen` in the middle, the `label` above it (a dash when there is none) |
| Shots | One or more `image` and `clip`, optional `text` and `note`, `caption` | Each picture or clip in turn, with `onScreen` as the title of the scene and `note` as a credit |
| Number | One or more `image` and `clip`, `number`, `label`, optional `text` and `note`, `caption` | The number over the pictures, with the `label` above and `onScreen` below it |

- Captions come in groups of two or three words, four now and then, unless the plan [says otherwise](#title-captions-and-number), and every scene needs its
  `caption` layer: this engine cannot leave them out.
- The title over a picture stays 1 to 2 seconds, or up to 4 when it has the whole
  sentence being said, unless the plan
  [says otherwise](#title-captions-and-number). What the voice says meanwhile is left
  out of the captions only when the title has it word for word; if not, both are shown
  and `render` warns with `VOZ_SIN_SUBTITULO`.
- Everything else is refused before rendering, naming the scene and the layer: the
  space layers, a `note` on a card, a `label` over a picture with no number or too
  long, and any setting of a
  layer that is not named here, such as `color`, `size`, `animate` or `plate`.
- Texts go on the middle of the frame, also when the margins of the sides are not equal.
  One across the edge of a picture that is lower than the frame, or less than 30 pixels
  from it, is refused with `TEXTO_SOBRE_BORDE`.
- It needs a real voice (`--audio` or `--tts`), and `audio.lufs` from -24 to -12.
- With `--audio`, leave about a second of silence between scenes. The engine cuts
  the recording there and leaves 0.3 seconds in the video. It refuses one it cannot
  cut safely, instead of guessing.
- It needs FFprobe, which comes with FFmpeg, and is tested with FFmpeg 9.1.
- Before there is a video, `check` says what `render` would refuse without needing the
  voice, as an error: a setting or a `highlight` ShortForge does not take, and, asked of
  the engine, anchors, `protect` and `crop` regions, pictures and clips that are too small
  or cannot be read, characters the font lacks and colors that cannot be read. For a
  region past a margin it says which side, by how much and, when there is a simple one,
  what to write. Some things are only notes, as `render` may take them with the real
  voice: a text over a region, and a region or a small picture with `move`. A file that
  is not there yet is noted, and the rest of the plan is checked without it. What depends
  on the voice waits for it: whether a title or a label fits, or a clip lasts long enough.
  No video is made: each clip is asked about as a blank picture of its size, taken from
  its first frame.
- There is no `out/textBoxes.json`: the engine itself refuses text that does not
  fit the margins or cannot be seen. `out/engine-report.json` ties the video to the
  engine's version, the script, the plan, the images, the clips, the music and the margins, and
  `check` fails if any of them changed.

What reads well with it, one large text at a time: a title in the first scene
only, in the words the voice says then; a number that comes in when the voice says
it; pictures that fill the screen (`"fit": "fill"`), with `whole` kept for one that
has to be seen entire; and no clip slower than 0.5. The
[script skill](../.agents/skills/script/SKILL.md) gives the rules in full.

### Pictures and clips

A scene shows its `image` and `clip` layers one after another, in the order of the
plan, with a hard cut between them, never one over another: a drawing over a photo
is composed with it into one file ([how](../.agents/skills/script/SKILL.md)). For
example, a clip and then a picture that enters when the word "leaf" is said:
`{"type": "clip", "asset": "work/seedling/assets/rain.mp4", "fit": "fill", "start": 12.5},`
`{"type": "image", "asset": "work/seedling/assets/leaf.png", "at": "@leaf", "transition": "punch"}`.

| Field | What it does | Default |
|---|---|---|
| `asset` | The file, inside the project, with its `<asset>.license.json`. A clip is MP4, MOV, M4V, WebM or MKV | required |
| `fit` | `whole` shows all of it, over a blurred copy where it does not reach. `fill` cuts it to cover the frame | `whole` |
| `center` | Only with `fill`: the point to keep in the middle: `x` and `y`, from 0 to 1. A picture with `fill` needs this or `protect` | 0.5 |
| `protect` | The part that must be seen: `x`, `y`, `width` and `height`, in fractions. With `fill` it is placed between the texts. With `whole`, a picture lower than the frame stays in the middle, where the captions can fall across its edge; without `protect` the engine places it above them, with the title or the number. Either way it is refused if it leaves the margins or a text covers it | none |
| `crop` | The part to use: `x`, `y`, `width` and `height`, in fractions. For black bars, a logo or a caption | all of it |
| `at` | When it starts: seconds from the start of the scene, `@word` (`@word#2` for the second time it is said; a number or a symbol goes in single quotes, as in `@'90'`) or `end-1.5`. Never in the first one; in all the others or in none | equal parts |
| `transition` | `punch`: it enters slightly enlarged and settles in 0.3 seconds. On a picture with no `move`, a good video can be refused with `IMAGEN_ORDEN`: give it `move` | none |
| `move` | Picture only, with `fill`: `type` is `in`, `out`, `left`, `right`, `up` or `down`, where the view goes, and `speed` is 1 to 10 percent per second (default 2). It starts anew with each picture | still |
| `start` | Clip only: second of the file where it starts | 0 |
| `speed` | Clip only: 0.1 to 4; 0.5 is half speed, and repeats frames. Below 0.5 the repeats show as jumps | 1 |
| `freeze` | Clip only: `true` holds the last frame when the clip is too short, instead of refusing it | `false` |

A picture or a clip, after its `crop`, needs at least 540 × 960 pixels with `fill`, and
540 of width or 960 of height with `whole`. The render checks that before making the
voice. A picture with `move` needs more, and that is only checked once the voice is made,
as it grows with the seconds and the speed. For up to 12 seconds, 720 × 1280 is enough at
the default speed, and 1080 × 1920 up to speed 5. So a 1080p clip (1920 × 1080)
fills the screen as it is, and a `crop` that takes more than a little of its height
is refused: choose what stays in view with `center`.

A file outside the project is refused: copy it to `work/<id>/assets/` with its license
file.

The sound of a clip is not used. The built-in engine has no clips and none of these
settings (only `asset`, for an image), and refuses the plan. With your own recording,
`@word` follows times worked out from its pauses, so look at those cuts. Another file
under the same name makes the video out of date, as another image does. If the license
asks for credit, give it in the description, and on screen with a `note` if the terms
ask for it.

### What stays still

`check` gives a note, never an error, when a picture or a drawing stays still for more
than 3 seconds: one without `move`, from when it enters until the next one does or its
scene ends. Captions and other texts changing over it do not count as movement; a number
does while it counts. A clip that moves is left alone, but the last frame that `freeze`
holds is measured the same way. The note names the scene, the file, its field in the plan
and the seconds. A video already approved or published gets none.

The limit is yours to set, in `shortforge.config.yaml`:

```yaml
check:
  stillSeconds: 3
```

What `check` can tell depends on what there is:

- **Before the first render** there is no voice, so only the time between two `at` of the
  same kind is known: both in seconds from the start of the scene (the first picture
  starts at 0), or both as `end-N` (the end of the scene counts as `end`). Those seconds
  are of the scene, not of the video. A picture next to an `@word`, equal parts, the last
  picture of a scene and the frozen end of a clip are not judged yet, and no note does
  not mean that nothing stays still.
- **After a render** of the current plan and script, the seconds are those of the video,
  taken from `out/composition.json`. After you change the plan or the script, it is back
  to what the plan fixes, until the next render.

It does not look inside a file: a still drawing inside a clip whose background moves, and
a clip that stops moving partway through, are not noted. Videos of the built-in engine
are not checked.

### Title, captions and number

`"highlight"` in a `text` layer draws some words of `onScreen` in the highlight color:
`{"type": "text", "highlight": "asleep"}`. They must be there, whole and in that order; capitals do not matter,
but punctuation does: in "Why does ice float?" the last word is `float?`.
It is for a title, so not with a number. The highlighted words get lines of their own,
apart from those before and after them, when they fit that way in three lines with letters
at least four fifths of the size they would have otherwise. If not, the lines break as
without `highlight`, and only the color marks the words.

Without `words` or `lines`, shorts-engine shares out the captions: two or three words in
each, and four when that avoids a word on its own or an ending like "and" or "the".

`words` (1 to 20) and `lines` (1 to 4) are the most a caption takes, whatever word it ends
in. `lines` alone goes with three words. Put them in `captions`, beside `scenes`, for the whole video, as in
`"captions": {"words": 4, "lines": 1}`, or in the `caption` layer of a scene, which wins:
`{"type": "caption", "words": 2}`.

These go in the plan, beside `scenes`, and count for the whole video:

| Field | What it does | Default |
|---|---|---|
| `captions.position` | Height of the captions, in percent from the top. What fits depends on the safe area: about 17 to 70 with the usual one, and the error gives the exact range | chosen by the engine, the same in every scene |
| `title.seconds` | How long a title stays, in seconds (0.5 to 60), or `"scene"` for the whole scene | 1 to 2 seconds: until a sentence ends, or before a word the title does not have. One with the whole sentence stays until the voice ends it, up to 4 |
| `countUp` | `true` makes the numbers count up, from the first one with as many digits: 640 starts at 100, and a single digit at 0. The count starts half a second before the voice says it. Some numbers, such as 2000, are refused with `TEXTO_DESBORDA` while they count: take `countUp` out for them | `false`: they come in with their final value |

The built-in engine has none of these settings and refuses the plan.

### The channel's style

`style` in `shortforge.config.yaml` gives every video of the channel its look, once.
All of it is optional: what you leave out is the engine's own.

```yaml
style:
  font: fonts/MyFont.ttf
  size: normal
  colors: { text: "#FFFFFF", outline: "#0E0F13", highlight: "#FFB000" }
  captions: { words: 4, lines: 1 }
```

| Field | What it does | Default |
|---|---|---|
| `font` | A `.ttf` or `.otf` file inside the project, up to 64 MB. Use one whose license lets you put it in your videos | Archivo SemiCondensed Black |
| `size` | `small`, `normal` or `large`. `large` is a choice for the person to make: fewer words fit in a line, so sentences break into more captions | `normal` |
| `colors` | `text`, `outline`, `highlight` (the word being said, and `highlight` in a title) and `background` (cards, and around a picture shown whole), as `"#RRGGBB"`, in quotes | `#FFFFFF`, `#0E0F13`, `#4CC9FF`, `#16181D` |
| `entrance` | How texts come in: `punch` or `soft` | `punch` |
| `highlightSpoken` | `false` stops coloring the word being said | `true` |
| `captions`, `title`, `countUp` | As [in the plan](#title-captions-and-number) | as in the plan |

- What the plan of a video says wins, field by field, and a `caption` layer wins over both.
  A plan cannot go back to the engine's own choice of `title`, `captions.position` or
  `words` and `lines`: write another value in it, or take the channel's out.
- An unknown field, a bad value or a font outside the project is refused before
  rendering. The engine also refuses a text or highlight color that is hard to read
  against the outline, and a highlight too close to the text color.
- The style is not part of what makes a video out of date. If you change it, or the
  font's file, `check` gives a note on the videos made before, which stay valid and
  approved. The next render of any of them takes the new style.
- The built-in engine does not use it: `render` says so in a line and goes on.

### Number, credit and pauses

A number belongs to the scene in `script.json`, as every text on screen:
`"label": "It may grow to", "number": {"value": 112, "suffix": " m"}`. `prefix`, `suffix`
and `decimals` (0 to 3) are optional. Without `decimals` the number shows the ones its value
has, and a value with more than 3 is refused. It needs a fact, as any number. In
`render-plan.json` give the scene a `number` layer and a `label` layer, over an
`image` or a `clip`. It comes in with its label when the voice says it, or at its
`at` (`{"type": "number", "at": "@one"}`), and leaves when the voice goes on. The caption
that says the same number is left out. If the voice goes on before the number can be read,
both are shown and `render` warns with `NUMERO_CON_SUBTITULOS`: give the number its own
sentence. With a unit on screen, such as `" m"`, the voice must say the unit too. If
the engine does not recognize how the narration says it, or finds it said twice with no
unit on screen, the number stays for the whole scene, or from its `at`, with the
captions, and `render` warns: give those words, unit included, as in
`"says": "one hundred and twelve meters"`, beside `value`. They must be there only once:
if it is said twice, add the words around one of them. If the voice does not say the number
at all, it stays the same way with no warning: check that the narration says it. The number is written as
in English (`12,500.5`) when the script is in English, and as in Spanish (`12.500,5`) in any
other language. Write a year in `onScreen`, not as a number; in the scenes after the
first, which have no title, the captions carry it.

The `note` of a scene is drawn small at the bottom, over a picture or a clip, in up to
two lines: a credit, or a word such as "Illustration". Its letters are 28 px of 1920, to
be read only by someone who looks for it, and `check` does not measure them.

`"pauseAfter": 1.5`, beside the `layers` of a scene, is the silence after its voice, in
seconds from 0 to 60 (0.3 without it): the one before the next scene, or the end of the
video. Music rises in one of 1.5 seconds or more.

The built-in engine has no `number` and no `pauseAfter`, and refuses the plan.

### Music

Add `music` to `render-plan.json`, beside `scenes`, and render with
`--engine shorts-engine`. The built-in engine has no music and refuses the plan.
For example: `"music": {"asset": "work/seedling/assets/calm.mp3", "volume": -16}`.

| Field | What it does | Default |
|---|---|---|
| `asset` | The file (WAV, M4A or MP3), inside the project, with its `<asset>.license.json` | required |
| `volume` | Level under speech, in dB from the voice, -40 to 0 | -13 |
| `rise` | How many dB it rises in pauses of 1.5 seconds or more, 0 to 12 | 5 |
| `start` | Second of the file where it starts, 0 to 3600 | 0 |

The music comes in over 0.3 seconds and fades out at the end. A short file repeats, without
its own fade-out until the last time. If the same part comes back in less than 4 seconds,
`render` warns with `MUSICA_REPITE_MUCHO` and says how many seconds of music it needs. Another file under the
same name, or another setting, makes the video out of date for `check` and
`qa-prep`, as another image does. A recording with a silence of about 9 seconds
inside one scene, over a sustained music, may be refused with `FRASE_AMBIGUA`:
shorten the silence. If the license asks for credit, give it in the description,
as for an image.

## Images and credits

For each scene, use engine layers or find a freely reusable image. Only use
an image the human offers if you can document its rights. Open the source
page and the license terms for that specific file. Check that the intended
use and any edits are allowed. If you cannot verify that, or a download
fails, use `background`, `text` and `caption` and keep going.

Save the file inside the video's `assets/` folder, outside generated `out/`.
The engine resolves `asset` from the project root and draws the first image
layer in a scene. For example, use
`{"type":"image","asset":"work/seedling/assets/leaf.png"}`.
Keep the extension when naming the adjacent record
`work/seedling/assets/leaf.png.license.json`. This example is fictional.

```json
{
  "license": "CC-BY-4.0",
  "source": "https://example.org/collection/leaf",
  "author": "Demo Herbarium",
  "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
  "title": "Seedling leaf",
  "changes": "cropped"
}
```

Required attribution goes in two places. The license record alone displays
nothing.

- **On screen, short:** author or title and the license, in the matching
  `script.json` scene's `note`, with `{"type":"note"}` in its layers. A note is
  one line: `Demo Herbarium, CC BY 4.0` fits, links do not.
- **In the video description, complete:** `posts[].description` in
  `work/<id>/publish-plan.json`, in every post. For each such image add a line
  with its title and author, the source link, the license name and link, and
  the edits made:

  ```text
  "Seedling leaf" by Demo Herbarium, https://example.org/collection/leaf,
  CC BY 4.0 https://creativecommons.org/licenses/by/4.0/, cropped.
  ```

The owner approves that file with the video, and `shortforge publish-plan <id>
--assist <network>` prints the description to copy. Choose another visual if
the terms require more on screen than a short credit, if even that cannot fit
legibly, or if the description has no room for the full attribution.

`shortforge check` validates the plan schema, rejects paths outside the
project and existing non-file targets, and requires readable JSON with
truthy `license` and `source` for each image and clip and for the music. Keep these records in the
subfolder because the item root only accepts known JSON artifacts.
A missing image can pass this check if its record exists (with
shorts-engine it gets a note). Render must read and decode the actual file. Verify the author, rights and visible
credit yourself. The checker does not verify them.
