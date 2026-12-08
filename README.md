# ShortForge

Make short vertical videos with AI agents, and keep the final say.

[![CI](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml?query=branch%3Amain)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Leer en español](README.es.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/video-flow.dark.svg">
  <img src="assets/diagrams/video-flow.svg" alt="One video end to end: idea, research, you pick the idea, script, render, check, blind QA, you approve. Publishing is not built yet." width="920">
</picture>

- **What it does:** AI agents (assistants that read files and run commands)
  research with sources, write the script and build the video. You pick the idea
  and [approve the result](docs/how-it-works.md#approving-a-video).
- **Who it is for:** people who use an AI coding tool and can type a few commands.
- **Any tool, any model:** the instructions are plain text files. Ready-made setup
  exists for [some tools](#compatibility) so far.
- **No orchestrator needed:** one agent can do it all. A program that coordinates
  several agents, such as Orca, is optional.

> **Early:** it does not publish videos, read statistics or answer comments yet.

## Quick start

<img src="assets/demo/venus-day.gif" alt="The demo video: captions about a day on Venus on plain backgrounds" width="130" align="right">

Needs [Node.js](https://nodejs.org) 20.12+, and
[FFmpeg](docs/getting-started.md#install) 6+ to build videos.

```sh
git clone https://github.com/federicoomartinok/shortforge.git && cd shortforge
npm ci && npm link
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

You edit one set of files, and `shortforge sync` writes what each tool expects.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/architecture.dark.svg">
  <img src="assets/diagrams/architecture.svg" alt="The shared core (rules, skills, roles, schemas, hooks) goes through shortforge sync to Claude Code, Codex and Gemini CLI or Antigravity. Cursor, OpenCode, Devin or Windsurf and Copilot have no setup yet." width="720">
</picture>

## How changes are made

Every change to ShortForge is checked automatically and reviewed before it lands.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/pr-cycle.dark.svg">
  <img src="assets/diagrams/pr-cycle.svg" alt="A change goes from a branch to a pull request, automatic checks, a review, at most two rounds of fixes, and merge." width="720">
</picture>

## Compatibility

| Tool | Ready-made setup | Tried inside the real tool |
|---|---|---|
| Claude Code | yes | only part: the isolated review |
| Codex, Gemini CLI | yes | no |
| Antigravity CLI | partial, no safety scripts | no |
| Cursor, OpenCode, Devin / Windsurf, Copilot | not yet | no |

[What each tool gets and enforces](docs/support.md).

## Learn more

- [Getting started](docs/getting-started.md): install, demo, commands.
- [How it works](docs/how-it-works.md): roles, handoffs, approval.
- [Memory and Obsidian](docs/memory.md): what is remembered between sessions.
- [How mistakes are caught](docs/verification.md): checks, hooks, reviews.
- [Contributing](CONTRIBUTING.md), [license](LICENSE),
  [third-party licenses](THIRD_PARTY.md).
- Diagrams as GIF, for sharing: [video](assets/diagrams/gif/video-flow.gif),
  [roles](assets/diagrams/gif/roles-cards.gif),
  [architecture](assets/diagrams/gif/architecture.gif),
  [changes](assets/diagrams/gif/pr-cycle.gif).
