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
| `stars` | A few still dots | `seed`, `count` |
| `planet` | A flat disc with a soft night side | `color`, `x`, `y`, `radius`, `from` (`x`, `y`, `radius` to ease from), `seconds` (length of that move) |
| `orbit` | A thin path around a star, with a dot going round | `x`, `y`, `radius`, `flatten`, `period` (one lap), `color` (the dot) |
| `text` | The scene's `onScreen` | `size` (largest font size), `color`, `animate` (`fade`) |
| `caption` | The scene's `narration`, in chunks | `plate` (`false` gives one clean line), `size`, `animate` (`fade`) |
| `note` | The scene's `note`, a footnote at the bottom of the safe area | none |
| `image` | A licensed image | `asset` (required, with `<asset>.license.json`) |

Scenes with `stars`, `planet` or `orbit` center their text on the frame, as far
as the safe area allows.

A scene without `image`, `stars`, `planet` or `orbit` gets a simple default
motif and a progress bar. A scene does not inherit layers: repeat them, and use
`from` to move the planet between scenes. `shortforge render` keeps the layers
you wrote.

See `examples/demo-channel/work/glass-rain/render-plan.json` for a full example.
