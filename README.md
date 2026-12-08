# ShortForge

A portable team of AI agents for producing short vertical videos, with a human
approving everything that gets published.

[Leer en español](README.es.md)

> **Status: early skeleton.** Today it covers idea, research, script and the
> checks around them. Rendering, publishing, metrics and replies are not built
> yet. It is not published to npm.

## Why

Most "automatic video" tools turn a topic into a clip in one command: no source
checking, no approval, tied to one vendor. ShortForge is the opposite:

- **Sourced facts.** No source means `unverified`, and the script cannot state it.
- **Human gates.** You pick the idea and approve the video. Approval is bound to
  the file's hash.
- **Portable.** Plain `AGENTS.md`, Agent Skills and JSON Schema. `sync` writes
  the files for Claude Code, Codex and Gemini.
- **Model neutral.** Roles ask for a tier (`small`, `medium`, `large`).
- **State in files.** One agent can run it all; several can share it.

## Quick start

Needs Node 20.12 or newer.

```sh
git clone <this repository> shortforge && cd shortforge
npm ci
npm link        # makes the `shortforge` command available

mkdir ../my-channel && cd ../my-channel
shortforge init --tool claude,codex,gemini
shortforge doctor
```

Fill in `channel/profile.md`, open the folder in your agent tool and ask it to
produce a video about a topic.

## Commands

| Command | What it does |
|---|---|
| `init` | Creates a project. Never overwrites your files. |
| `sync --tool claude,codex,gemini` | Generates each tool's agents, skills and hooks. `--check` only compares. |
| `doctor` | Checks the setup, probes the hooks, finds outdated generated files. |
| `check` | Validates `work/<id>/` against the schemas and the fact and approval rules. |
| `status` (or `estado`) | Lists work items. |
| `eval --offline` | Runs recorded cases that the checks must accept or reject. |

Try it on the fictional demo: `shortforge check --dir examples/demo-channel`.

## Obsidian as external memory (optional)

An agent forgets when a session ends, when you switch tools and when its context
is compacted. ShortForge keeps what matters in plain Markdown inside your
project, so it survives all three, and any IDE or model reads the same files.

```sh
shortforge init --memory obsidian
```

This adds notes linked with `[[wikilinks]]` (decisions, pending, lessons,
discarded, one per work item). Open the project folder as an
[Obsidian](https://obsidian.md) vault to browse them, see the graph and correct
by hand what your agents remember. You have the last word: notes win over an
agent's recall.

Obsidian is optional. Nothing in ShortForge depends on it, its settings or its
plugins, and a plain `init` creates a flat `memory/` folder.

## Layout

| Path | Content |
|---|---|
| `AGENTS.md` | Rules for any agent. |
| `.agents/skills/` | `research`, `script`, `blind-qa`, `produce-video`. |
| `roles/` | `orchestrator`, `researcher`, `scriptwriter`, `blind-qa`. |
| `schemas/` | The contract for every handoff. |
| `hooks/` | Guards: no media playback, no hand-edited approvals or outputs, encoding warnings. |
| `cli/` | The `shortforge` command. |
| `docs/` | [Tool support and limits](docs/support.md), [decisions](docs/decisions/). |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under [Apache-2.0](LICENSE).
