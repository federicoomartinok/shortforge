# 0001: `sync` uses its own small generator, not rulesync

Status: accepted. Evaluated with rulesync 44.0.0.

## Question

Can rulesync be the engine behind `shortforge sync`? The bar: it cleanly covers
roles, hooks and MCP for Claude Code, Codex and Gemini.

## What was tried

A sample `.rulesync/` source with one subagent, one skill, two hooks and one MCP
server, generated for each target.

| Target | Subagents | Hooks | MCP | Skills |
|---|---|---|---|---|
| `claudecode` | yes | yes | yes | yes |
| `codexcli` | yes | yes | yes | yes |
| `geminicli` | no | no | no | no |
| `antigravity-cli` | yes | partial | yes | yes |

(`antigravity` and `antigravity-ide` were tried too: the first supports none of
these, the second behaves like `antigravity-cli`.)

## Decision

Write our own generator (`cli/lib/sync.mjs`).

## Reasons

1. **Gemini CLI is not covered.** The `geminicli` target skips all four features.
2. **Hook matchers are not translated.** A matcher of `shell` was written as is
   into the Claude Code and Codex files, where no tool has that name. The guard
   would never fire, silently.
3. **Antigravity hooks are flagged by rulesync itself** as likely to fail with
   relative paths.
4. **Roles need our mapping anyway.** `tier` and `access` would have to be
   expanded into per-tool blocks before rulesync could read them.
5. **Weight.** About 90 MB and 136 packages, against two small runtime
   dependencies of our own (`yaml`, `ajv`).

## Consequences

- We maintain the per-tool formats. The source (`roles/`, `.agents/skills/`,
  `hooks/`) stays tool-neutral, so the engine can be replaced later.
- MCP output is not generated yet: there is no MCP server before the publishing
  phase. Revisit this decision then, since MCP is where rulesync does well.
