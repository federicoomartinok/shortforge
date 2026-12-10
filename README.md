<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo.dark.svg">
    <img src="assets/brand/logo.svg" alt="ShortForge" width="360">
  </picture>
</h1>

Make short vertical videos with AI agents, and keep the final say.

[![CI](../../actions/workflows/ci.yml/badge.svg?branch=main)](../../actions/workflows/ci.yml?query=branch%3Amain)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Leer en español](README.es.md)

- **What it does:** AI agents (assistants that read files and run commands)
  research with sources, write the script and build the video. You pick the idea,
  and [you approve the video](docs/how-it-works.md#approving-a-video) by running
  `shortforge approve` and typing a code.
- **Who it is for:** people who use an AI coding tool and can type a few commands.
- **Any tool, any model:** the instructions are plain text files. Ready-made setup
  exists for [some tools](#compatibility) so far.
- **One agent is enough:** it can do every step. A program that coordinates
  several agents, such as Orca, is optional.

> **Early:** it does not publish videos or send replies. It can read
> [statistics](docs/metrics.md) and sort [comments](docs/comments.md) from files
> you export, and draft answers for you to send.

<img src="assets/diagrams/video-flow.svg" alt="One video end to end: idea, research, you pick the idea, script, render, check, blind QA, you approve. Publishing comes later." width="720">

Words in the picture: **orchestrator** is the role that moves the work from step
to step. **Render** means building the video. **Blind QA** is a review by an agent
that never saw the script. **Safe area** is the part of the screen the app's
buttons do not cover, and **loudness** is how loud it sounds. At a **human gate**
the agent is told to wait for you.

## See it in action

<p align="center">
  <img src="assets/demo/planet-short.gif" alt="The demo video: a blue planet on a dark background under the figure 5,400 mph" width="300">
</p>

[Watch the demo with sound][demo-video] (15 s, made by the engine; the planet
is an artist's impression).

## Quick start

Needs [Node.js](https://nodejs.org) 20.12+, and
[FFmpeg](docs/getting-started.md#install) 6+ (a free video program) to build
videos.

```sh
git clone https://github.com/federicoomartinok/shortforge
cd shortforge
npm ci
npm link
shortforge init --dir ../my-channel --tool claude,codex,gemini
```

Then open `my-channel` in your AI tool and ask for a video.
[Full guide and demo](docs/getting-started.md).

## Who does what

Each step has its own job, from research to your approval.

<img src="assets/diagrams/roles-cards.svg" alt="Six numbered steps in order: research, script, render, blind QA (a review without the script), human approval, where you unlock the video, and publishing, which is coming soon." width="720">

## One core, several tools

You edit one set of files, and the `shortforge sync` command writes what each AI
tool expects.

<img src="assets/diagrams/architecture.svg" alt="The neutral core (rules, how-to guides, roles, file formats, safety scripts) goes through the sync command to your AI tool: Claude Code, Codex, Gemini CLI, Cursor, OpenCode, Devin or Windsurf, Copilot or, partly, Antigravity. Publishing is coming soon." width="830">

## How changes are made

A change to ShortForge is prepared on a **branch** (a separate copy) and proposed
as a **pull request**. Automatic checks (**CI**, one per name in its box) and a
review come before the **merge** into the main version.

<img src="assets/diagrams/pr-cycle.svg" alt="A change goes from a branch to a pull request, automatic checks, a review, at most two rounds of fixes, and merge." width="720">

## Compatibility

| Tool | Ready-made setup | Tried inside the real tool |
|---|---|---|
| Claude Code | yes | partly: some safety scripts and the reviewer |
| Codex, Gemini CLI, Cursor, OpenCode, Devin / Windsurf, Copilot | yes | no |
| Antigravity CLI | partial | no |

[What each tool gets and enforces](docs/support.md).

## Learn more

- [Getting started](docs/getting-started.md): install, demo, commands.
- [How it works](docs/how-it-works.md): who does what, how work is passed on,
  approval.
- [Memory](docs/memory.md), with the optional Obsidian note app: what is remembered between sessions.
- [Connectors](docs/connectors/README.md): accounts, permissions and policy, and
  [YouTube](docs/connectors/youtube.md) (private uploads and replies; tested
  against a local mock, not yet against the real API) and
  [Facebook](docs/connectors/facebook.md) (Page Reels as drafts) and
  [Instagram](docs/connectors/instagram.md) (Reels, public at once, only with
  your approval); both tested only against a local mock of Meta's Graph API,
  never against a real account.
- [How mistakes are caught](docs/verification.md): checks and reviews.
- [Harness rules](docs/harness.md): who writes what, proof of done, loop limits.
- [Contributing](CONTRIBUTING.md), [license](LICENSE),
  [third-party licenses](THIRD_PARTY.md).
- Diagrams as GIF, for sharing: [video](assets/diagrams/gif/video-flow.gif),
  [roles](assets/diagrams/gif/roles-cards.gif),
  [architecture](assets/diagrams/gif/architecture.gif),
  [changes](assets/diagrams/gif/pr-cycle.gif).

<!-- The demo video address lives only here. -->
[demo-video]: ../../releases/download/v0.1.0/planet-short.mp4
