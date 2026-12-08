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
   the first seconds.
3. One idea per scene. About 2.5 spoken words per second; the total should match
   `targetSeconds`. Do not set timing: it comes from the voice at render time.
4. Put fact ids in `facts` on every scene that states one. Unverified facts stay
   out; if one is essential, word it as unconfirmed and set `hedged: true`.
5. `onScreen` is short enough to read at a glance. `visual` describes material
   that is original or freely licensed.

**Done when:** `shortforge check` passes and reading only the narration still
makes sense.
