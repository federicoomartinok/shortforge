# Tool support

What `sync` generates. "Tested" means with simulated events in `test/`, not a
live session, unless stated.

| | Claude Code | Codex | Gemini CLI | Antigravity CLI |
|---|---|---|---|---|
| Rules | `CLAUDE.md` imports `AGENTS.md` | reads `AGENTS.md` | `context.fileName` | reads `AGENTS.md` (unverified) |
| Skills | `.claude/skills/` | reads `.agents/skills/` | reads `.agents/skills/` | reads `.agents/skills/` (unverified) |
| Agents | `.claude/agents/*.md` | `.codex/agents/*.toml` | `.gemini/agents/*.md` | `.agents/agents/*.md` (unverified) |
| Hooks | `.claude/settings.json` | `.codex/hooks.json` | `.gemini/settings.json` | `.agents/hooks.json` (with `--tool gemini`) |

## What was verified

| Tool | Hooks | `eval --tool` |
|---|---|---|
| Claude Code | simulated events, plus a live run (2.1.337, Windows) | run live |
| Codex | simulated events only | not verified |
| Gemini CLI | simulated events only | not verified |
| Antigravity CLI | simulated events only | not implemented |

Simulated events follow each tool's documented payload; the URLs are in
`test/hook-events.test.mjs`.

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
