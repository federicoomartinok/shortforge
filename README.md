# ShortForge

[![CI](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml?query=branch%3Amain)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Leer en español](README.es.md)

## What is this?

ShortForge helps you make short vertical videos (like YouTube Shorts, TikTok or
Reels) with AI agents. An **AI agent** is an assistant that can read files and
run commands on your computer to finish a task.

The agents research a topic, write the script and build the video. You make the
two decisions that matter: which idea to produce, and whether the finished video
is good enough.

**Who is it for?** People who already use an AI coding tool, such as Claude Code,
Codex or Gemini CLI, and are comfortable typing a few commands in a terminal.

**What do you get?**

- A step-by-step way of working that your AI tool can follow.
- Facts with sources. A fact without a source is marked `unverified`, and the
  script may not present it as true.
- A vertical video file built on your computer.
- Automatic checks on that video, and a second review by an agent that has not
  seen the script.
- A last step that is yours: you look at the video and approve it.

> **Status: early.** Today it covers the idea, the research, the script, a basic
> video and the checks around them. It does **not** publish videos, read viewer
> statistics or answer comments yet. It is not published to npm (the Node.js
> package registry), so you install it from this repository.

## How one video is made

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/video-flow.dark.svg">
  <img src="assets/diagrams/video-flow.svg" alt="One video end to end: idea, research, you pick the idea, script, render, check, blind QA, you approve. Publishing is not built yet." width="920">
</picture>

Two ideas appear in this picture:

- A **role** is a job description for an agent: what it does, what it may read and
  what it must hand back. There are four: `orchestrator` (moves the work along),
  `researcher`, `scriptwriter` and `blind-qa`.
- A **human gate** is a point where the agent is told to stop until you decide.

**Render** means building the video file. **Blind QA** (quality assurance) is a
review by an agent that never saw the script, so it only notices what a viewer
would notice.

<details>
<summary>The same journey as a chart, including what happens on failure</summary>

```mermaid
flowchart TD
  I["Idea<br/>orchestrator"] --> R["Research<br/>researcher"]
  R --> G1{{"Human gate 1<br/>you pick the idea"}}
  G1 --> S["Script<br/>scriptwriter"]
  S --> V["shortforge render<br/>video and voice"]
  V --> C["shortforge check"]
  C -- fails --> S
  C -- passes --> Q["Blind QA<br/>blind-qa"]
  Q -- fails --> S
  Q -- passes --> G2{{"Human gate 2<br/>you write approval.json"}}
  G2 -.-> N["Schedule, publish, measure<br/>not built yet"]
```

You can run all of this with a single agent. It then plays each role in turn,
following a **skill**: a file with instructions for one kind of task. The skill
for a whole video is called `produce-video`.

</details>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/roles-cards.dark.svg">
  <img src="assets/diagrams/roles-cards.svg" alt="One card per step: research, script, render, blind QA, human approval, and publishing, which is not built yet." width="920">
</picture>

### How work passes from one role to the next

Each time work changes hands (a **handoff**), the result is saved as a small data
file in JSON format, called an **artifact**. A **schema** describes what that file
must contain, and `shortforge check` rejects it if something is missing or wrong.

```mermaid
sequenceDiagram
  participant O as Orchestrator
  participant W as Another role
  participant C as shortforge check
  participant Q as Blind reviewer
  participant H as You
  O->>W: only the files this role needs
  W-->>O: one artifact (a JSON file)
  O->>C: does it match its schema and the rules?
  alt there are errors
    C-->>O: list of errors
    O->>W: fix these
  else it passes
    O->>O: note the progress in state.json
  end
  O->>Q: only the folder with still images of the video
  Q-->>O: review report with evidence
  O->>H: please approve
  H-->>O: approval.json, tied to this exact video file
```

Your approval records a **hash** of the video: a fingerprint of the file. If the
video changes afterwards, the approval stops counting.

### Approving a video

You create `work/<id>/approval.json` yourself. First get the hash of the video:

| System | Command, from your project folder |
|---|---|
| Windows (PowerShell) | `(Get-FileHash work/<id>/out/video.mp4).Hash.ToLower()` |
| macOS | `shasum -a 256 work/<id>/out/video.mp4` |
| Linux | `sha256sum work/<id>/out/video.mp4` |

Then write the file. All of these fields are required
([schema](schemas/approval.schema.json)):

```json
{
  "id": "<id>",
  "approvedBy": "your name",
  "approvedAt": "2026-01-15T12:00:00Z",
  "video": "out/video.mp4",
  "videoSha256": "<the 64-character hash>",
  "platforms": ["youtube"]
}
```

**What this does and does not guarantee.** `shortforge check` verifies that the
file is complete and that the hash matches the video. It cannot tell **who** wrote
it. That agents must not write it is a rule they are given. Hooks also block
common attempts in Claude Code, Codex and Gemini CLI (Codex and Gemini ask you to
trust the project's hooks first). Antigravity and other tools rely on the
instruction alone.

An agent working alone should save its progress or ask you after at most four
steps in a row. This is an instruction it is given; no code enforces it.

## Why it works this way

Many "automatic video" tools turn a topic into a clip with one command: nobody
checks the facts, nobody approves it, and it only works with one company's AI.
ShortForge does the opposite:

- **Sourced facts.** No source, no claim.
- **You stay in charge.** Approval is a file that you write and that is tied to
  one exact video ([what that guarantees](#approving-a-video)).
- **Not tied to one tool.** The instructions are plain text files.
- **Not tied to one AI model.** Roles ask for a size (`small`, `medium` or
  `large`), and you decide which model each size means.
- **Progress is saved in files.** You can stop and continue later, even with a
  different tool.

## Quick start

You need [Node.js](https://nodejs.org) 20.12 or newer. To build videos you also
need **FFmpeg 6 or newer** (a free program for video and audio) with libx264, its
H.264 video encoder. ShortForge does not include FFmpeg:

| System | Command |
|---|---|
| Windows | `winget install Gyan.FFmpeg` or `choco install ffmpeg` |
| macOS | `brew install ffmpeg` |
| Linux (Ubuntu 24.04 or newer) | `sudo apt install ffmpeg` |

ShortForge looks for a full path in the `SHORTFORGE_FFMPEG` environment variable,
then in your `PATH`.
Ubuntu 22.04 installs FFmpeg 4.4, which is too old. See also [third-party licenses](THIRD_PARTY.md).

```sh
git clone https://github.com/federicoomartinok/shortforge.git
cd shortforge
npm ci          # installs the dependencies
npm link        # makes the `shortforge` command available

mkdir ../my-channel && cd ../my-channel
shortforge init --tool claude,codex,gemini
shortforge doctor
```

`init` creates your project, and `doctor` tells you whether it is set up
correctly. Keep only the tools you use in the `--tool` list; for Antigravity,
use `gemini`. If you want linked notes for Obsidian, add `--memory obsidian` to
this first `init` ([why](#using-obsidian-optional)).

Then describe your channel (name, tone, language) in `channel/profile.md`, open
the folder in your AI tool and ask it to produce a video about a topic.

## Try the demo video

The repository includes a made-up channel. From the `shortforge` folder:

```sh
npm run demo    # no internet and no accounts needed
shortforge check --dir examples/demo-channel
```

<img src="assets/demo/venus-day.gif" alt="The demo video: captions about a day on Venus on plain backgrounds" width="270">

This animation is that demo video (`npm run demo:gif` rebuilds it).

The demo uses a **silent voice**, which makes a draft: no sound, timing estimated
from the number of words, and it cannot be approved. For a spoken English voice
that runs on your own computer:

```sh
npm install kokoro-js          # once; the voice model downloads on first use
shortforge render venus-day --dir examples/demo-channel --tts kokoro
```

`check` looks at the finished video:

- picture size, frame rate and length;
- **loudness**, in LUFS, the unit for how loud audio sounds (target -14, give or
  take 1);
- that all text is inside the **safe area**, the part of the screen that the app's
  own buttons and captions do not cover. The margins are in
  `channel/platforms/*.json`. They are estimates, so adjust them to what the apps
  show today;
- that the script, the settings and the images have not changed since the video
  was built.

## Works with your AI tool

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/architecture.dark.svg">
  <img src="assets/diagrams/architecture.svg" alt="The shared core (AGENTS.md, skills, roles, schemas, hooks) goes through shortforge sync to Claude Code, Codex and Gemini CLI or Antigravity. Cursor, OpenCode, Devin or Windsurf and Copilot have no adapter yet." width="920">
</picture>

The instructions are written once, in a shared core:

- `AGENTS.md`: the rules every agent follows;
- skills and roles, as described above;
- schemas, which describe the artifacts;
- **hooks**: small scripts that your AI tool runs before or after an action, to
  block it or warn you. For example, they block common ways of playing sound on
  your computer or editing your approval. `sync` sets them up for Claude Code,
  Codex and Gemini CLI only; other tools rely on the instructions.

Each AI tool expects its files in its own places. `shortforge sync` writes them
for you from the shared core. The part that does this for one tool is called an
**adapter**.

```mermaid
flowchart LR
  subgraph core["Shared core: the only thing you edit"]
    A["AGENTS.md"]
    K["skills"]
    R["roles"]
    J["schemas"]
    H["hooks"]
  end
  K --> S(["shortforge sync"])
  R --> S
  S --> CC["Claude Code<br/>.claude/"]
  S --> CX["Codex<br/>.codex/"]
  S --> GM["Gemini CLI<br/>.gemini/"]
  S --> AG["Antigravity<br/>.agents/agents/"]
  A -. read directly .-> CC & CX & GM & AG
  H -. run by each tool .-> CC & CX & GM
```

### What has been tested

A **live** test means we ran it inside the real AI tool. A **simulated** test
means our automatic tests send the hooks the same kind of message the tool would.

| Tool | What `sync` writes | Tested live | Tested with simulations |
|---|---|---|---|
| Claude Code | agents, skills, hooks | only the isolation of blind QA | hooks |
| Codex | agents, hooks | no | hooks |
| Gemini CLI | agents, hooks | no | hooks |
| Antigravity CLI | agents (folder not confirmed) | no | no hooks written |
| Cursor | nothing yet | no | no |
| OpenCode | nothing yet | no | no |
| Devin / Windsurf | nothing yet | no | no |
| Copilot | nothing yet | no | no |

Tools without an adapter may still read `AGENTS.md` on their own. We have not
tried it. Details and limits: [tool support](docs/support.md).

## Memory that survives

An agent forgets what happened when a session ends, when you switch tools, or
when a long conversation is shortened to save space. ShortForge gives your
project a place for what matters (decisions, pending tasks, lessons, discarded
ideas), in Markdown, a plain text format. The agents are asked to write those
notes; no command or hook does it for them. Any tool can read those files, and so can you.
If a note and an agent's memory disagree, the note wins.

```mermaid
flowchart LR
  AG["Any agent,<br/>any tool"] <--> MD[("memory/<br/>text notes")]
  AG <--> ST[("work/<br/>progress of each video")]
  YOU["You"] --> MD
  YOU -. optional .-> OB["Obsidian app"]
  OB <-.-> MD
```

### Using Obsidian (optional)

[Obsidian](https://obsidian.md) is a free app for browsing folders of text notes.

```sh
shortforge init --memory obsidian
```

Use it the first time you run `init` in a project. `init` never overwrites
files, so notes that already exist stay without links.

This creates notes that link to each other with `[[note-name]]` links, the syntax
Obsidian uses. For example, `[[decisions]]` points to the note called
`decisions`. Open your project folder in Obsidian (it calls that a "vault") to
jump between notes, see them as a graph and correct them by hand. Without
Obsidian, those links are just plain text and everything else works the same.

A plain `shortforge init` creates a simple `memory/` folder without links.

## How mistakes are caught

```mermaid
flowchart TD
  subgraph local["While your video is made"]
    H["Hooks<br/>block risky actions"]
    C["shortforge check<br/>files, facts, approval, video"]
    Q["Blind QA<br/>review without the script"]
    H --> C --> Q
  end
  subgraph repo["When ShortForge itself is changed"]
    E["Evals<br/>examples the checks must<br/>accept or reject"]
    CI["CI<br/>automatic tests on every change"]
    E --> CI
  end
```

Two limits to know about. Hooks prevent accidents, but they are not a security
barrier: a determined command can get around them. And only in Claude Code is the
blind reviewer actually blocked from reading the script; other tools rely on the
instruction.

## Commands

| Command | What it does |
|---|---|
| `init` | Creates a project. Never overwrites your files. |
| `sync --tool claude,codex,gemini` | Writes each tool's files. With `--check` it only reports what is out of date. |
| `doctor` | Checks your setup, tries the hooks and finds outdated files. |
| `render <id>` | Builds the video in `work/<id>/out/`: the mp4, a cover, a sheet of still frames and the position of every text. |
| `qa-prep <id>` | Copies what the blind reviewer may see into `work/<id>/qa-input/`. |
| `check` | Checks the artifacts, the facts, the approval and the video. |
| `status` (or `estado`) | Lists your videos and where each one is. |
| `eval --offline` | Runs the example cases that the checks must accept or reject. |

`<id>` is the short name of one video, such as `venus-day`.

## What is in the repository

| Path | Content |
|---|---|
| `AGENTS.md` | Rules for any agent. |
| `.agents/skills/` | `research`, `script`, `blind-qa`, `produce-video`. |
| `roles/` | `orchestrator`, `researcher`, `scriptwriter`, `blind-qa`. |
| `schemas/` | What each artifact must contain. |
| `engine/` | The program that draws and builds the video. |
| `providers/tts/` | Voices (text to speech): `silent` and `kokoro`. |
| `hooks/` | The guard scripts. |
| `cli/` | The `shortforge` command. |
| `docs/` | [Tool support and limits](docs/support.md), [design decisions](docs/decisions/). |

## Contributing

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/pr-cycle.dark.svg">
  <img src="assets/diagrams/pr-cycle.svg" alt="A change goes from a branch to a pull request, automatic checks, a review, at most two rounds of fixes, and merge." width="920">
</picture>

Changes arrive as a **pull request**: a proposal to merge your work into the main
version. Automatic checks (**CI**) run on it, then someone reviews it. After two
rounds of fixes, the repository owner decides what happens next.

```mermaid
flowchart LR
  B["Your branch"] --> P["Pull request"] --> CI{"Checks pass?"}
  CI -- no --> F["Fix"]
  CI -- yes --> RV{"Review<br/>found problems?"}
  RV -- "yes, up to 2 rounds" --> F
  F --> P
  RV -- no --> M["Merge"]
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under [Apache-2.0](LICENSE).

Animated GIF copies of the diagrams, for sharing:
[video flow](assets/diagrams/gif/video-flow.gif),
[roles](assets/diagrams/gif/roles-cards.gif),
[architecture](assets/diagrams/gif/architecture.gif),
[pull requests](assets/diagrams/gif/pr-cycle.gif).
