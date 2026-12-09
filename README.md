# ShortForge

Make short vertical videos with AI agents, and keep the final say.

[![CI](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml?query=branch%3Amain)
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

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/video-flow.dark.svg">
  <img src="assets/diagrams/video-flow.svg" alt="One video end to end: idea, research, you pick the idea, script, render, check, blind QA, you approve. Publishing is not built yet." width="920">
</picture>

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
git clone https://github.com/federicoomartinok/shortforge.git
cd shortforge
npm ci
npm link
shortforge init --dir ../my-channel --tool claude,codex,gemini
```

Then open `my-channel` in your AI tool and ask for a video.
[Full guide and demo](docs/getting-started.md).

## Who does what

Each step has its own job, from research to your approval.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/roles-cards.dark.svg">
  <img src="assets/diagrams/roles-cards.svg" alt="One card per step: research, script, render, blind QA (a review without the script), human approval, and publishing, which is not built yet." width="720">
</picture>

## One core, several tools

You edit one set of files, and the `shortforge sync` command writes what each AI
tool expects.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/architecture.dark.svg">
  <img src="assets/diagrams/architecture.svg" alt="The neutral core (rules, how-to guides, roles, file formats, safety scripts) goes through the sync command to your AI tool: Claude Code, Codex, Gemini CLI, Cursor, OpenCode, Devin or Windsurf, Copilot or, partly, Antigravity. Publishing is not built." width="830">
</picture>

## How changes are made

A change to ShortForge is prepared on a **branch** (a separate copy) and proposed
as a **pull request**. Automatic checks (**CI**, one per name in its box) and a
review come before the **merge** into the main version.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/pr-cycle.dark.svg">
  <img src="assets/diagrams/pr-cycle.svg" alt="A change goes from a branch to a pull request, automatic checks, a review, at most two rounds of fixes, and merge." width="720">
</picture>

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
- [Connectors](docs/connectors/README.md): accounts, permissions and policy (no
  real network yet).
- [How mistakes are caught](docs/verification.md): checks and reviews.
- [Harness rules](docs/harness.md): who writes what, proof of done, loop limits.
- [Contributing](CONTRIBUTING.md), [license](LICENSE),
  [third-party licenses](THIRD_PARTY.md).
- Diagrams as GIF, for sharing: [video](assets/diagrams/gif/video-flow.gif),
  [roles](assets/diagrams/gif/roles-cards.gif),
  [architecture](assets/diagrams/gif/architecture.gif),
  [changes](assets/diagrams/gif/pr-cycle.gif).

<!-- The demo video address lives only here. -->
[demo-video]: https://github.com/federicoomartinok/shortforge/releases/download/v0.1.0/planet-short.mp4
