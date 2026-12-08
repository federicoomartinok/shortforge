# Tool support

What `sync` generates. "Tested" means with simulated events in `test/`, not a
live session, unless stated.

| | Claude Code | Codex | Gemini CLI | Antigravity CLI |
|---|---|---|---|---|
| Rules | `CLAUDE.md` imports `AGENTS.md` | reads `AGENTS.md` | `context.fileName` | reads `AGENTS.md` (unverified) |
| Skills | `.claude/skills/` | reads `.agents/skills/` | reads `.agents/skills/` | reads `.agents/skills/` (unverified) |
| Agents | `.claude/agents/*.md` | `.codex/agents/*.toml` | `.gemini/agents/*.md` | `.agents/agents/*.md` (unverified) |
| Hooks | `.claude/settings.json` | `.codex/hooks.json` | `.gemini/settings.json` | not generated |

## Limits

- Codex and Gemini ask you to trust project hooks before running them.
- Hooks are a guardrail, not a security boundary: a determined shell command can
  get around a pattern match. `shortforge check` verifies approvals and hashes.
- `access` limits the tools of a subagent. It does not limit the main agent.
- Blind review relies on instructions: no tool is told to deny reading
  `script.json`.
- `sync` never overwrites a file it did not generate. If you already have a
  `.claude/settings.json`, move your settings to `.claude/settings.local.json`.

## Hook contract

Each script in `hooks/` reads JSON on stdin and writes JSON on stdout:

```
in:  { "event": "pre-shell|pre-write|post-write", "cwd", "command"?, "paths"? }
out: { "decision": "allow|warn|block", "reason"? }     exit code 2 when blocking
```

`hooks/run.mjs` translates each tool's payload to this and back.
