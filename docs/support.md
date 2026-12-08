# Tool support

[Back to the README](../README.md)

## One shared core

A **skill** is a file with instructions for one kind of task. A **role** is the
job description of an agent. A **schema** describes what a data file must contain.

The instructions are written once, in a shared core:

- `AGENTS.md`: the rules every agent follows;
- skills and roles, as described above;
- schemas, which describe the artifacts;
- **hooks**: small scripts that your AI tool runs before or after an action, to
  block it or warn you. For example, they block common ways of playing sound on
  your computer or editing your approval. `sync` sets them up for Claude Code,
  Codex, Gemini CLI and Antigravity CLI; other tools rely on the instructions.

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
  H -. run by each tool .-> CC & CX & GM & AG
```

## What is generated and tested

What `sync` generates. "Tested" means with simulated events in `test/`, not a
live session, unless stated.

Live so far, all in Claude Code: the hook runs and `eval --tool` listed below, and
the `blind-qa` subagent being denied `script.json`. Cursor, OpenCode, Devin/Windsurf and Copilot have no adapter yet.

| | Claude Code | Codex | Gemini CLI | Antigravity CLI |
|---|---|---|---|---|
| Rules | `CLAUDE.md` imports `AGENTS.md` | reads `AGENTS.md` | `context.fileName` | reads `AGENTS.md` (unverified) |
| Skills | `.claude/skills/` | reads `.agents/skills/` | reads `.agents/skills/` | reads `.agents/skills/` (unverified) |
| Agents | `.claude/agents/*.md` | `.codex/agents/*.toml` | `.gemini/agents/*.md` | `.agents/agents/*.md` (unverified) |
| Hooks | `.claude/settings.json` | `.codex/hooks.json` | `.gemini/settings.json` | `.agents/hooks.json` (with `--tool gemini`) |

## What was verified

| Tool | Hooks | `eval --tool` |
|---|---|---|
| Claude Code | simulated events, plus live runs (2.1.337, Windows): shell, Write and Monitor | run live |
| Codex | simulated events only | not verified |
| Gemini CLI | simulated events only | not verified |
| Antigravity CLI | simulated events only | not implemented |

Simulated events follow each tool's documented payload; the URLs are in
`test/hook-events.test.mjs`.

## Approval

`shortforge approve` is the only writer of `approval.json`. It needs an
interactive terminal and a typed code, and seals the file with a key in
`~/.shortforge/` (or `SHORTFORGE_HOME`). `shortforge check` rejects an approval
without a valid seal. This holds in every tool, with or without hooks. A machine
without the key, such as CI, cannot verify an approval and rejects it.

## Known gaps

| Gap | What still covers it |
|---|---|
| A program running as your user could read the key, or drive a fake terminal, and approve | `AGENTS.md` forbids it, the hook blocks the plain commands, and this version publishes nothing |
| Shell commands are matched by pattern: scripts, aliases or `cd` then a relative write get through | The `approval` check for approvals, the `render` check for outputs |
| A player started from inside a script or another program | `AGENTS.md` only |
| MCP tools and Claude's experimental code mode may write files without a matched tool call | The `approval` and `render` checks |
| Commands you type with `!` do not go through hooks | They are yours |
| Skill `!` commands are guarded only from Claude Code 2.1.332 | `AGENTS.md`; this project's skills have none |
| Codex does not run hooks again for input typed into a running command | `AGENTS.md`, the `approval` check |

## Limits

- Codex and Gemini ask you to trust project hooks before running them.
- Antigravity's docs do not say which folder a hook command runs in, nor what
  happens when it crashes. The command assumes it starts inside the project.
- Shell writes are matched by pattern. `cd work/<id>/out` followed by a relative
  write is not caught.
- Hooks are a guardrail, not a security boundary: a determined shell command can
  get around a pattern match. `shortforge check` verifies approvals and hashes.
- `access` limits the tools of a subagent. It does not limit the main agent.
- Blind review isolation is **enforced only in Claude Code**, where the hook knows
  the calling subagent is `blind-qa` and denies reads outside
  `work/<id>/qa-input/`. Codex and Gemini do not report the caller to hooks, so
  there it relies on instructions. The work item id in the path can hint at the
  topic.
- `sync` never overwrites a file it did not generate. If you already have a
  `.claude/settings.json`, move your settings to `.claude/settings.local.json`.

## Hook contract

Each script in `hooks/` reads JSON on stdin and writes JSON on stdout:

```
in:  { "event": "pre-shell|pre-read|pre-write|post-write", "cwd", "agent"?, "command"?, "paths"? }
out: { "decision": "allow|warn|block", "reason"? }     exit code 2 when blocking
```

`hooks/run.mjs` translates each tool's payload to this and back.
