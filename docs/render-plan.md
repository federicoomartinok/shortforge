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
| `image` | A licensed image | `asset` (required, with `<asset>.license.json`) |

`note` and `caption` text is never drawn smaller than 2% of the frame height
(38 px of 1920): text that does not fit at that size makes `render` ask you to shorten it, and `check` refuses a
render with smaller text. A `size` is a largest size, not a smallest: below 38 on a
`caption` or `note`, `render` stops with the same "shorten it" message even for a
short text, so leave `size` at 38 or more.

Scenes with space layers center their text on the frame, as far
as the safe area allows.

A scene without `image` or any space layer gets a simple default
motif and a progress bar. A scene does not inherit layers: repeat them, and use
`from` to move the planet between scenes. `shortforge render` keeps the layers
you wrote.

See `examples/demo-channel/work/glass-rain/render-plan.json` for a full example.
