---
name: produce-video
description: Walk one video from idea to approval-ready in a single agent session. Use when asked to make a short and there is no separate team running the steps.
license: Apache-2.0
metadata:
  mode: solo
---

# Produce a video (solo mode)

State lives in files, so you can stop and resume at any step: read
`work/<id>/state.json` first.

1. **Idea.** Pick an id (lowercase, hyphens), create `work/<id>/`, write
   `idea.json` and `state.json`.
2. **Research.** Use the `research` skill (researcher subagent if available).
3. **Gate: the human picks the idea.** Show the title and verified facts, then
   wait.
4. **Script.** Use the `script` skill.
5. **Render.** Run `shortforge render <id>`. The default voice is silent (a
   draft). For a real voice use `--tts kokoro` (English, optional install).
6. **Check and blind QA.** Run `shortforge check`, then `shortforge qa-prep <id>`
   and use the `blind-qa` skill in a fresh context that has not seen the script.
   Fix the source and render again if it fails; never edit files in `out/`.
7. **Gate: the human approves** by running
   `shortforge approve <id> --platforms <list> --by <name>` in their own terminal.
   Give them the command; never run it or write `approval.json`. Nothing is
   published without it. Publishing is not available in this version.

Run `shortforge check` after each step. Use at most four automatic steps in a row
before saving state or asking the human.
