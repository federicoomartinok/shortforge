# Render plan layers

`work/<id>/render-plan.json` owns timing and layers. The script owns every word
and figure shown. The contract is `schemas/render-plan.schema.json`.

Space layers are drawn in the order listed. Text and captions are always on top.
`x` and `y` are fractions of the frame (0.5 is the center), `radius` is in
pixels, colors are `#rrggbb`, and times are in seconds. Everything is generated:
the same plan gives the same frames.

| Layer | What it draws | Fields (all optional) |
|---|---|---|
| `background` | Flat color | `color` |
| `glow` | Soft round light | `x`, `y`, `radius`, `color`, `strength` (0 to 1) |
| `stars` | Starfield with three depths | `seed`, `count`, `zoom` (length of an opening dive) |
| `planet` | Lit, rotating sphere with noise texture and atmosphere | `seed`, `style` (`bands` or `continents`), `colors`, `atmosphere`, `x`, `y`, `radius`, `period` (one turn), `from` (`x`, `y`, `radius` to travel from), `seconds` (length of that move) |
| `orbit` | Ring or moon around the scene's planet | `body` (`ring` or `moon`), `distance` and `size` (in planet radii), `flatten`, `tilt` (radians), `period`, `phase`, `color` |
| `rain` | Streaks blown sideways | `seed`, `count`, `color`, `slope` |
| `text` | The scene's `onScreen` | `size` (largest font size), `color`, `animate` (`pop`) |
| `counter` | Counts up the first number of each `text` line | `seconds` |
| `caption` | The scene's `narration`, in chunks | `size`, `karaoke` (highlight word by word), `color` (highlight) |
| `note` | The scene's `note`, a small footnote at the bottom of the safe area | none |
| `image` | A licensed image | `asset` (required, with `<asset>.license.json`) |

A counter only animates a number that the script already states, and always ends
on that exact text, so the plan cannot introduce a figure. Karaoke timing is
spread over each caption by word length; it is not aligned to the voice.

A scene without `image`, `glow`, `stars`, `planet` or `rain` gets a simple
default motif. A scene does not inherit layers: repeat them, and use `from` to
move the planet between scenes. `shortforge render` keeps the layers you wrote.

See `examples/demo-channel/work/glass-rain/render-plan.json` for a full example.
