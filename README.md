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
  and [you approve the video](docs/how-it-works.md#approving-a-video) by saying
  OK; `shortforge approve` records it with the video's hash.
- **Who it is for:** people who use an AI coding tool; the agent can type the
  commands.
- **Any tool, any model:** the instructions are plain text files. Ready-made setup
  exists for [some tools](#compatibility) so far.
- **One agent is enough:** it can do every step. A program that coordinates
  several agents, such as Orca, is optional.

> **Early:** publishing needs your confirmation in the browser. ShortForge can read
> [statistics](docs/metrics.md) and sort [comments](docs/comments.md) from files
> you export, and draft answers for you to send.

<img src="assets/diagrams/video-flow.svg" alt="One video end to end, in twelve steps: idea, research, you pick the idea, script, visuals, render, check, blind QA, posts for your chosen networks, you approve the video and posts, publishing in your browser after your yes, and measuring from the figures you export." width="720">

Words in the picture: **orchestrator** is the role that moves the work from step
to step. **Render** means building the video. **Blind QA** is a review by an agent
that never saw the script. **Visuals** are the drawings or licensed images the
agent prepares for each scene, without asking you for any. **Posts** are the
titles and texts for each network. **Safe area** is the part of the screen the app's
buttons do not cover, and **loudness** is how loud it sounds. At a **human gate**
the agent is told to wait for you.

## See it in action

<p align="center">
  <img src="assets/demo/planet-short.gif" alt="The demo video: a blue planet on a dark background under the figure 5,400 mph" width="300">
</p>

[Watch the demo with sound][demo-video] (15 s, made by the engine; the planet
is an artist's impression).

## Say this to your agent

Get this repository (or ask your agent to), open its folder in your AI tool and
say:

> I have this idea and want to make these shorts: …

The agent creates your channel, asks what it needs in one message, and shows you
a first frame before making the rest. It is told to ask before installing
anything, and nothing is approved without you.

## Quick start

Needs [Node.js](https://nodejs.org) 20.12+, and
[FFmpeg](docs/getting-started.md#install) 6+ (a free video program) to build
videos.

```sh
git clone https://github.com/federicoomartinok/shortforge
cd shortforge
npm ci
npm link
shortforge init --dir ../my-channel --tool "claude,codex"
```

On Windows, if PowerShell says running scripts is disabled, type `npm.cmd` and `shortforge.cmd` ([more](docs/getting-started.md#install)).
With Codex, first start `codex` in the project folder, trust it, run `/hooks` and trust the ShortForge hooks: until then Codex skips them. A clone of this repository has hooks of its own, and Codex asks for the same approval there.

Then describe your channel in `my-channel/channel/profile.md`, open the folder in your AI tool and ask for a video.
`shortforge doctor` says what the project still needs.
You don't need to provide images. The agent draws each scene or finds a freely licensed image.
The default silent draft cannot be approved. [Record yourself with your phone](docs/voice.md#record-yourself-with-your-phone) or [plug in a text-to-speech](docs/voice.md#two-ways-to-bring-your-own-voice) first.
[Full guide and demo](docs/getting-started.md).

## Who does what

Each step has its own job, from research to publishing.

<img src="assets/diagrams/roles-cards.svg" alt="Six numbered steps in order: research; script and visuals; render and check; blind QA (a review without the script); your approval of the video and posts; and assisted publishing from your browser after your yes." width="720">

## One core, several tools

You edit one set of files, and the `shortforge sync` command writes what each AI
tool expects.

<img src="assets/diagrams/architecture.svg" alt="The neutral core (rules, how-to guides, roles, file formats, safety scripts) goes through the sync command to your AI tool: Claude Code, Codex, Gemini CLI, Cursor, OpenCode, Devin or Windsurf, Copilot or, partly, Antigravity. Sources and memory notes feed the tool, which makes video.mp4; you approve it, then publish from your browser." width="830">

## How changes are made

A change to ShortForge is prepared on a **branch** (a separate copy) and proposed
as a **pull request**. Automatic checks (**CI**, one per name in its box;
`risk-label` only labels how risky the change is and blocks nothing) and a
review come before the **merge** into the main version. Agents never edit,
skip or weaken a test to get a green run; a pull request that touches `test/` or `evals/`
must explain it in a "Test changes" section.

<img src="assets/diagrams/pr-cycle.svg" alt="A change goes from a branch to a pull request, six automatic checks (tests, privacy-scan, sync-check, evals, render and risk-label), a review, at most two rounds of fixes, and merge. A high-risk change also needs the owner's OK." width="720">

## Publishing

Before you approve, the agent prepares `work/<id>/publish-plan.json` and shows you the posts and networks. Ask for the packet after approval.

ShortForge prepares everything: the video, the texts, the AI label, the date
and the approval. Then the agent helps you publish **from each network's own
website, in your own browser**, where you are already signed in: YouTube Studio,
TikTok Studio, Meta Business Suite (Facebook) and Instagram on the web. It uses
the browser tool your IDE has: [Claude in Chrome](https://claude.com/chrome) is
the example; Playwright MCP, Cursor's browser or Antigravity's browser are
alternatives. With none, it guides you step by step.

```sh
shortforge publish-plan <id> --assist tiktok   # what to copy; read-only
```

It refuses without your approval of that exact video. The agent never types
your passwords or codes, never solves a CAPTCHA or accepts terms, and asks you
before pressing "Schedule" or "Publish". See the
[`publish-assist` skill](.agents/skills/publish-assist/SKILL.md).

This is the recommended way. Optional: for YouTube only, an
[API connector](docs/connectors/README.md) can upload private videos from your
own Google project. It has never been tried against the real API.

## Compatibility

Recommended, the two we use:

| Tool | Ready-made setup | Tried inside the real tool |
|---|---|---|
| Claude Code | yes | partly: some safety scripts and the reviewer |
| Codex | yes | no |

Also available, **not tried**: Gemini CLI, Cursor, OpenCode, Devin / Windsurf,
Copilot (ready-made setup) and Antigravity CLI (partial setup).

[What each tool gets and enforces](docs/support.md).

## Learn more

- [Getting started](docs/getting-started.md): install, demo, commands.
- [How it works](docs/how-it-works.md): who does what, how work is passed on,
  approval.
- [Practices of a real channel](docs/practices.md): publishing queue, folders by state,
  versions per network, brand and content plan, as templates.
- [Memory](docs/memory.md), with the optional Obsidian note app: what is remembered between sessions.
- [Publishing from the browser](.agents/skills/publish-assist/SKILL.md): the
  default way to publish.
- [Connectors](docs/connectors/README.md) (optional): accounts, permissions and
  policy, and [YouTube](docs/connectors/youtube.md) (private uploads and
  replies; tested against a local mock, never against the real API).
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
