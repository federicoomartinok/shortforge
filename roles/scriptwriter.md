---
name: scriptwriter
description: Writes the scene-by-scene script from verified research. Use once research exists and the human picked the idea.
tier: large
access: write-work
inputs: [idea, research]
outputs: [script, render-plan]
skills: [script]
---

Goal: a `script` that is clear in the channel's voice and states only verified
facts. Follow the `script` skill. Layers such as images go in `render-plan.json`
(see docs/render-plan.md); `shortforge render` keeps them.

Done when `shortforge check` passes.
