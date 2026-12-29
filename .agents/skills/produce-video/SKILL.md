---
name: produce-video
description: Walk one video from idea to approval-ready in a single agent session. Use when asked to make a short and there is no separate team running the steps.
license: Apache-2.0
metadata:
  mode: solo
---

# Produce a video (solo mode)

To resume, read `work/<id>/state.json` first.

0. **Before producing.** Tell them how it goes: they pick the ideas, a second
   reader who has not seen the script reviews each video, and nothing is approved
   without them. Do not ask whether to do that review; a permission prompt stays
   their call.
   Then, if `channel/profile.md` or their request leaves any of these open, ask
   for all of them in one message, never one at a time, each with a suggested
   value so that "yes, go" answers everything but the networks:
   - audience; tone; language and accent;
   - voice: record themselves; the computer's own voice (you write
     `tts/<name>.mjs` to save it to a file; it often sounds flat and may lack
     their accent); or a voice of their own (`<shortforge>/docs/voice.md`);
   - networks; length; number of videos;
   - style of images. Suggest what the `script` skill says: a real, freely licensed
     photo or clip under every scene, with a drawing on it for what cannot be seen.
     Leave photos out only if they ask. A yes to this allows no download: the list is
     still asked (AGENTS.md rule 11);
   - look of the texts: the usual one (white letters with a dark outline, and the
     word being said in light blue), or their own font, colors and size (small,
     normal, large). Suggest the usual one, with the normal size. `large` only if
     they choose it, told its cost: fewer words fit in a line, so sentences break
     into more captions. Ask once per channel; do not insist.
   Networks have no default: only what they name counts. If their answer leaves
   them out, ask again; never fill one in.
   Save the answers in `channel/profile.md`, and the look in `style` in
   `shortforge.config.yaml` (`<shortforge>/docs/render-plan.md`, "The channel's
   style"). Only shorts-engine draws it. Their font must be a file they may use.
1. **Idea.** Pick an id (lowercase, hyphens), create `work/<id>/`, write
   `idea.json` and `state.json`.
2. **Research.** Use the `research` skill (researcher subagent if available).
3. **Gate: the human picks the idea.** Show the title and verified facts, then
   wait.
4. **Script and visuals.** Use the `script` skill. Use images the human
   offers only if cleared. Never ask for images to proceed. Before downloading,
   ask once for all of them (AGENTS.md rule 11). If they say no, or no picture
   passes, draw those scenes as the `script` skill says; with shorts-engine,
   more than one needs their yes first, unless the channel asks for no photos. Before any voice, a fresh agent opens every source and says whether
   it states that fact and whether each script line matches it; fix what fails.
   With no other agent, do it in a separate pass, opening each source again, and
   tell them it was not independent. Note who checked in the `scripted`
   `evidence` line.
5. **Render.** Run `shortforge render <id>`, adding `--engine shorts-engine` if
   you chose it. The default voice is silent (a draft that cannot be approved).
   For a real one use `--audio <file>` or `--tts <name>` (your own text-to-speech
   in `tts/<name>.mjs`: copy there a module they already have); see
   `<shortforge>/docs/voice.md`.
   When they asked for several videos, render the first one, show them one
   representative still of it (`out/cover.jpg` or a frame of `out/sheet.jpg`,
   with its full path) and wait for their yes before making the rest. That yes
   is about the style, the look of the texts included; it approves no video.
   When they record their voice, ask in one message, with each video's narration
   as numbered lines, one per scene, and this one instruction: "Record each video
   in one take. Pause briefly and naturally at each punctuation mark, and for about
   a second between lines, never that long inside a line. Save it in `<full path of the project>/recordings/` as `<id>.m4a`
   (or `.mp3` or `.wav`, if your phone makes those) and tell me when it is there.
   To get it from your phone to this computer without installing anything, send
   it to yourself with the email or chat you already use and save it in that
   folder." Write the real full path and file names, and offer no other place.
   Then render with `--audio recordings/<id>.m4a`.
6. **Check and blind QA.** If `render` warned with `ORDEN_SIN_VERIFICAR`, cut
   frames at the seconds it names (`ffmpeg -ss`), see that the picture moves on,
   and give the person those seconds to watch before approving. Run `shortforge check`. If it notes that a scene
   "starts at an estimate", the picture can change mid-sentence, and the blind
   review cannot hear it: ask them to record again, with about a second of silence
   between scenes. Then run `shortforge qa-prep <id>`
   and use the `blind-qa` skill in a fresh context that has not seen the script.
   If it fails, redo only the `unit` each failed check names and keep the rest:
   `script` with the `script` skill, `voice` with a new `--tts` render, `render`
   in `render-plan.json` layers, `text` in the script's `onScreen` text, or for
   captions in its `narration` (or the caption layer in `render-plan.json`). Then
   render and run blind QA again; never edit files in `out/`.
7. **Prepare posts.** Write `work/<id>/publish-plan.json` yourself before
   asking for approval. Follow `schemas/publish-plan.schema.json`. Use the item
   `id` and one entry in `posts` per network the human named.
   Include `platform`, `title` and `visibility` (private or draft by default).
   Add the description, tags and `scheduledAt` with time zone when known.
   For each image, clip or music whose `.license.json` requires attribution, put the full
   attribution in every post's `description`: title, author, source link,
   license name and link, and edits made (`<shortforge>/docs/render-plan.md`).
8. **Gate: the human approves.** Ask once, when blind QA has passed and the posts
   are written, for every video in the same message: the full path of its
   `video.mp4`, its networks and post texts, each post's `visibility` and
   `scheduledAt` with its time zone, and what the blind review found. Ask for no
   OK to a video before that message has all of it. For a YouTube post that is
   `public` with a time, say that it goes public by itself then: this message is
   the only notice before they approve. Only after they say OK
   in this conversation, run
   `shortforge approve <id> --by <name>` with their name. Never write
   `approval.json` by hand. Changes to the video or plan need fresh approval.
9. **Optional publishing help.** On request, use `publish-assist` to prepare
   the packet with `shortforge publish-plan <id> --assist <network>` and guide
   the human in their browser. Wait for a separate yes before pressing Publish
   or Schedule.

Run `shortforge check` after each step. When a step is done, set `step` in
`state.json` and its `evidence`: what proves it (`check` with the output line,
`test` with its name, or `capture` with a path inside `work/<id>/`).

When you hand a step to a subagent, give it the brief in `roles/orchestrator.md`.
Its "done" is a claim: check the evidence yourself before you record it.

Limits are in `shortforge.config.yaml` under `limits`: `maxTurns` automatic
steps in a row before you save state and ask the human, `maxCostUsd` per item, and
`maxRetries`, the failed rounds of review or blind QA per item: with 2, stop at
the second one that fails. Then show the person what failed, with its frame, and
offer to go on. Only they can give more rounds.

When you start or resume a run, delete `outcome` and clear `blocked`. When you
stop, set both together: `outcome` to how the run ended, and never call it done
unless it is `success`:

- `success`: the item reached its next gate; `blocked` is null.
- `budget`: a cap in `limits` was reached; `blocked` names which.
- `stall`: the same failure came back with no progress; `blocked` says which.
- `blocked`: it needs the human or an outside fix; `blocked` says what.

Before you drop an approach (an angle, a hook, a fix), add it to `rejected` in
`state.json` with `what`, `why` and `evidence`. On resume, read `rejected` and do
not try those again.
