# Tool support

[Back to the README](../README.md)

Recommended: **Claude Code** and **Codex**, the two we use. The other tools are
also available and have not been tried.

## One shared core

A **skill** is a file with instructions for one kind of task. A **role** is the
job description of an agent. A **schema** describes what a data file must contain.

The instructions are written once, in a shared core:

- `AGENTS.md`: the rules every agent follows;
- skills and roles, as described above;
- schemas, which describe the artifacts;
- **hooks**: small scripts that your AI tool runs before or after an action, to
  block it or warn you. For example, they block common ways of playing sound on
  your computer or editing your approval. `sync` sets them up for every tool
  below.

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
  H --> S
  S --> CC["Claude Code<br/>.claude/"]
  S --> CX["Codex<br/>.codex/"]
  S --> GM["Gemini CLI, Antigravity<br/>.gemini/ .agents/"]
  S --> CU["Cursor<br/>.cursor/"]
  S --> OC["OpenCode<br/>.opencode/"]
  S --> DV["Devin / Windsurf<br/>.devin/"]
  S --> CP["Copilot<br/>.github/"]
  A -. read directly .-> CC & CX & GM & CU & OC & DV & CP
```

`shortforge sync --tool all` covers the seven; or name them: `claude`, `codex`,
`gemini`, `cursor`, `opencode`, `devin`, `copilot`.

## What is generated and tested

"Live" means seen in a real session of that tool. "Simulated" means tests in
`test/` that feed the generated files events shaped as the tool documents them.
"Native" means the tool's docs say it reads the file itself, so `sync` writes
nothing; this was not tried live.

Live so far, all in Claude Code (2.1.337, Windows): hooks, `eval --tool` and the
`blind-qa` subagent being denied `script.json`. None of the other tools has been
run.

| | Claude Code | Codex | Gemini CLI | Antigravity CLI |
|---|---|---|---|---|
| Rules | `CLAUDE.md` imports `AGENTS.md` | native | `context.fileName` | native (unverified) |
| Skills | `.claude/skills/` | native | native | native (unverified) |
| Agents | `.claude/agents/*.md` | `.codex/agents/*.toml` | `.gemini/agents/*.md` | `.agents/agents/*.md` (unverified) |
| Hooks | `.claude/settings.json`: live | `.codex/hooks.json`: simulated | `.gemini/settings.json`: simulated | `.agents/hooks.json` (with `--tool gemini`): simulated |
| `eval --tool` | live | not verified | not verified | not implemented |

| | Cursor | OpenCode | Devin / Windsurf | GitHub Copilot |
|---|---|---|---|---|
| Rules | native [1] | native [4] | native [7] | native [10] |
| Skills | native [2] | native [5] | native [8] | native [11] |
| Agents | `.cursor/agents/*.md` (`readonly`) [3] | `.opencode/agents/*.md` (`permission`) [6] | `.devin/agents/*.md` (`allowed-tools`), experimental in Devin [9] | `.github/agents/*.agent.md` (`tools`) [12] |
| Hooks | `.cursor/hooks.json` (shell, read, write, delete, search): simulated [13] | `.opencode/plugins/shortforge.js`: simulated [14] | `.devin/hooks.v1.json`: simulated [15] | `.github/hooks/shortforge.json`: simulated [16] |
| Blind review isolation | not supported: file hooks do not name the caller [13] | simulated [14] | not supported: payload does not name the caller [15] | simulated, see below [16] |
| Broken-encoding warning | not supported: `afterFileEdit` takes no output [13] | simulated, V1 plugin API only | simulated | simulated |
| `eval --tool` | not implemented | not implemented | not implemented | not implemented |

Not verified, tool by tool:

- **Arguments of file tools.** Cursor (`Write`, `Delete`), Devin (all file
  tools) and Copilot (`edit`, `create`, `apply_patch`) do not document them.
  The guard accepts `file_path`, `filePath`, `path` and `target_file`, and
  **blocks a write in which it finds none**. If every write is blocked, that is
  the cause: please report the tool and version. The same holds for the folder
  a search names: under another argument name it is not checked.
- **Patches.** Only the `*** ... File:` format is understood; any other patch is
  blocked.
- **Copilot isolation** assumes `agentType` carries the agent's name; the docs
  only say it is reported "when known".
- **Shell and working directory** of hook commands are not documented for every
  tool. The commands use no shell variables. On Windows they were run through
  `powershell.exe` with simulated events, not through the tools.
- **VS Code** shares Copilot's formats. Its docs list only `.github/skills/` for
  its Copilot harness, so reading `.agents/skills/` there is unverified.
- **Grok Build.** Cursor's docs now live under Grok Build as its "Agents Window",
  which is what the Cursor column covers. For the `grok` terminal tool only
  `AGENTS.md` is documented well enough to rely on
  (https://docs.grok.com/build/features/project-rules); its agent format and
  hook payloads are not, so nothing is claimed.
- **Windsurf** is covered as Devin Desktop with its Devin Local agent
  (https://docs.devin.ai/desktop/devin-local/customizations). The legacy Cascade
  agent: not supported.

### Deny rules (Claude Code)

The generated `.claude/settings.json` also denies some actions outright, in Bash
and in PowerShell. Your own `permissions` in that file stay; `sync` adds each
rule once, and adds one back if you delete it.

| Denied | Why |
|---|---|
| reading `.env`, `.env.local`, `.env.*.local`, `secrets/` | credentials are yours |
| `git reset --hard`, `clean`, `checkout .`, `checkout --`, `restore`, `stash drop` and `clear` | they throw away work that may not be saved anywhere else |
| `git push --force` and `-f` | rewrites history others hold |
| `gh pr merge` | merging is your decision |

The agent cannot undo its own edits with those commands, or force-push after a
rebase: do that yourself. The `git` rules also cover `git -C <folder>`, and
`checkout .` with options or a name before the dot. A rule matches the text of a
command, so another spelling, or a script that reads or deletes by itself, gets
through. It also refuses a `git -C <folder> commit -m` whose message has such
words inside, for example " clean " or " restore ": put the message in a file and
use `-F`.

Things to know when you sync several tools:

- Cursor, Devin and Copilot also load `.claude/settings.json`, so with `claude`
  synced too, both guards run.
- Devin reads `.agents/agents/` too, which `--tool gemini` fills with agents that
  have no tool limits. Which of two same-named agents wins is not documented.
- Copilot's cloud agent only sees committed files: commit `.github/` and
  `hooks/` if you use it.
- OpenCode and Copilot expect their own model names in `shortforge.config.yaml`.
  Copilot's cloud agent may ignore `model`.
- Cursor, OpenCode, Devin and Copilot need the `hooks/` folder of the same
  version, unchanged; `sync` stops and names the files that differ.

Sources (read 2026-12-08):

1. https://docs.grok.com/build/agents-window/rules
2. https://docs.grok.com/build/agents-window/skills
3. https://docs.grok.com/build/agents-window/subagents
4. https://opencode.ai/docs/rules/
5. https://opencode.ai/docs/skills/
6. https://opencode.ai/docs/agents/ and https://opencode.ai/docs/migrate-v1
7. https://docs.devin.ai/cli/extensibility/rules
8. https://docs.devin.ai/cli/extensibility/skills/overview
9. https://docs.devin.ai/cli/subagents
10. https://docs.github.com/en/copilot/reference/custom-instructions-support
11. https://docs.github.com/en/copilot/concepts/agents/about-agent-skills
12. https://docs.github.com/en/copilot/reference/custom-agents-configuration
13. https://docs.grok.com/build/agents-window/hooks (cursor.com/docs redirects there)
14. https://opencode.ai/docs/plugins/ and https://github.com/anomalyco/opencode/blob/v1.19.6/packages/plugin/src/index.ts
15. https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks
16. https://docs.github.com/en/copilot/reference/hooks-configuration

## Tool limits per role

A role gets only the tools its `access` needs (`read-only`, `read-web`,
`write-work`); there is no separate tools field. Fewer tool definitions also
cost fewer tokens on each call ([harness](harness.md)). No role needs an MCP
server, so a generated tool list names none. What each adapter writes, and
whether the tool then loads only those tools:

| Tool | Field `sync` writes | Only the listed tools load |
|---|---|---|
| Claude Code | `tools` | yes |
| Gemini CLI | `tools` | yes |
| Devin / Windsurf | `allowed-tools` | yes, experimental in Devin |
| GitHub Copilot | `tools` | yes |
| OpenCode | `permission`: denies edit, shell, web and `task` as `access` says | no: denied tools are refused, the rest load |
| Codex | `sandbox_mode` | no: the sandbox limits writes, not which tools load |
| Cursor | `readonly` | no: a read-only switch only |
| Antigravity CLI | nothing (`.agents/agents/`) | no |

"Yes" means the tool's docs describe the field as the list of allowed tools. That
unused definitions are left out of the context, and so cost nothing, was not
measured here. `test/cli.test.mjs` checks that only the `read-web` role gets web
tools.

## MCP

ShortForge ships no MCP server yet, so `sync` writes no MCP configuration for any
tool. When it does, these are the project files to generate:

| Tool | File | Source |
|---|---|---|
| Claude Code | `.mcp.json` | https://code.claude.com/docs/en/mcp |
| Codex | `.codex/config.toml` | https://learn.chatgpt.com/docs/extend/mcp |
| Gemini CLI | `.gemini/settings.json` | https://geminicli.com/docs/tools/mcp-server/ |
| Cursor | `.cursor/mcp.json` | https://docs.grok.com/build/agents-window/mcp |
| OpenCode | `opencode.json` | https://opencode.ai/docs/mcp-servers/ |
| Devin / Windsurf | `.devin/mcp_config.json` | https://docs.devin.ai/cli/extensibility/mcp/configuration |
| Copilot CLI | `.mcp.json` or `.github/mcp.json` (cloud agent: repository settings) | https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers |

The first three links were not re-read for this table.

## What the guard protects

The delete, move, rename and write rules work on **resolved paths**, not on the
text of the command: quotes, comments, redirections, continued lines, `cd`,
globs (against the real files), `$PWD`, `~` and one level of `bash -c`,
`sh -c`, `pwsh -Command` or `cmd /c` are followed first.

| Protected | Delete, move, rename | Write |
|---|---|---|
| A work item with `out/` or `qa-input/`, and everything in it | blocked | only `out/`, `qa-input/` and the files below |
| `approval.json`, `channel/policy.yaml`, `work/<id>/actions.log`, `memory/actions.log`, `memory/actions.lock` | blocked | blocked, appending included |
| `~/.shortforge/` (or `SHORTFORGE_HOME`): `connections.*` | blocked | blocked, and reading too |

A shell fed from the line itself (a here-document, `echo ... | bash`) has its
commands read the same way; fed from a file, a download or another program
(`curl ... | sh`), it is refused. The same goes for what any program not known
to read plain data is fed on its input, and for `node` or `python` code fed that
way that could change files or run programs. A `work/` or `channel/` that is a link is
protected under both its names.

A folder above the secrets (such as your home folder) is closed to any program
that names it or runs in it, except a short list of plain, shallow reads such as
`ls` and `cat`. A shell or `node` fed inside a loop, `if`, `case` or group is
judged like any other; text that holds a variable counts as unreadable.

A delete from outside a project that reaches into it through a directory link (a
junction on Windows) is refused, whether it names the link, what is in it or a
folder that holds it. The projects counted are the one the command runs in, the
one `CLAUDE_PROJECT_DIR` names and the one the running hooks are installed in, so
after a `cd` into a clone the real one still counts when the variable names it or
the running hooks are its own. Where a tool starts the hooks inside a clone and
names no project (Codex may not), only the clone is protected this way.

A folder that holds any of these is protected as a whole. **When a target cannot
be worked out** (a variable, a substitution, a list from a pipe), the command is
blocked and the message says why: write the path out.

Four `shortforge` commands are the human's and are blocked:
`schedule run` (it publishes what is due, without asking when the policy says
`auto`), `reply` (it sends replies, also without asking under `auto`), `connect`
(grants permissions on an account) and `disconnect` (destroys the stored token). `schedule <id> --at` stays allowed: it only writes a pending
entry. The CLI's own appends to the logs do not go through hooks.

## Approval

`shortforge approve <id> --by <name>` is the only writer of `approval.json`. The
owner says OK in the conversation and the orchestrator runs it; it records the
sha1 and sha256 of the video. `shortforge check` rejects an approval whose
hashes are not the video's, in every tool, with or without hooks. The file is not
signed, so a hand-written one with the right hashes passes `check`; the hook
(where tools run hooks) and `AGENTS.md` are what stop that.

## Publishing

Publishing needs your approval (`approve`, the default). The one exception is an
action you set to `auto` in `channel/policy.yaml`, which still needs a passing
blind QA of that video. The `approval` check does not cover `auto`;
`shortforge audit` does, after the fact: it flags an `auto` send the policy
does not allow or that had no passing blind QA of that video
([harness](harness.md#after-the-fact-shortforge-audit)). The recommended
way to publish is from each network's website, in your browser (the
`publish-assist` skill). The YouTube API connector is optional and has never been
tried against the real API. See [connectors](connectors/README.md).

## Known gaps

| Gap | What still covers it |
|---|---|
| An agent runs `approve`, or writes `approval.json`, without the owner's OK; the file is not signed | `AGENTS.md` forbids it; the hook blocks hand-written files; the hashes tie the approval to one video; the optional YouTube connector has never been tried against the real API |
| A script file, a program of your own, an alias or a function does the deleting or writing | The `approval` check for approvals, the `render` check for outputs |
| Tools the path rule does not read, such as `rsync --delete`, `robocopy /mir`, `git reset --hard`, `git apply` or `tar --remove-files` | The same checks; git history |
| A folder that holds `~/.shortforge/` reaches a program through a variable or from inside a script | `AGENTS.md` |
| A player started from inside a script or another program | `AGENTS.md` only |
| MCP tools and Claude's experimental code mode may write files without a matched tool call | The `approval` and `render` checks |
| Commands you type with `!` do not go through hooks | They are yours |
| Skill `!` commands are guarded only from Claude Code 2.1.332 | `AGENTS.md`; this project's skills have none |
| Codex does not run hooks again for input typed into a running command | `AGENTS.md`, the `approval` check |
| An editor's own ex commands or scripts write a protected file in a way the hook does not read: `:source` of a file, `:normal` keystrokes that type a write, `sp | wq`-style chains split inside a string, a `-s` script, `:read !` or `:!` shell lines, a path built by a Vim, Lua or Python script from values read at run time, Emacs `--load` or `-l` of a file | The hook reads the ex commands in `-c`, `--cmd` and `+cmd`, `:g`, `:windo`-style wrappers, `:execute`, `:file`, `writefile()`, scripts, and `emacs --eval` / `emacsclient -e`; a path joined from several strings is joined and judged, one half computed at run time (a variable, `format`, a substitution such as `replace-regexp-in-string`) is refused; everything else is held by the `approval` and `render` checks and `AGENTS.md` |
| A send that got past every gate before it (a policy changed later, a script of your own, a log written elsewhere) | `shortforge audit`, run daily: it reads the logs and state files and works in every tool, with or without hooks |

## Limits

- Codex, Gemini, Cursor, Devin and Copilot ask you to trust the project or its
  hooks before running them.
- OpenCode only logs a plugin that fails to load, and carries on unguarded.
- Antigravity's docs do not say which folder a hook command runs in, nor what
  happens when it crashes. The command assumes it starts inside the project.
- The path guard reads a command as both bash and PowerShell, so it can refuse a
  line only one of them would act on.
- A line in a patch that looks like a `*** ... File:` header is checked like one,
  even when it is only context, so a patch to a document that quotes one can be
  refused.
- Hooks are a guardrail, not a security boundary: a determined shell command can
  get around a pattern match. `shortforge check` verifies approvals and hashes.
- In a script written into the line (`python -c`, `node -e`) the guards read only
  what is spelled out: a path in quotes, or a variable given one in that line. A
  path built from pieces, a function under another name and a script file are not
  followed. Nor does the sound guard follow a media file named through a variable
  or a built path, or commands a shell reads from a pipe. Guessing there would
  refuse ordinary commands.
- `access` limits the tools of a subagent. It does not limit the main agent.
- Blind review isolation is **seen working only in Claude Code**, where the hook
  knows the calling subagent is `blind-qa` and denies reads outside
  `work/<id>/qa-input/`. In OpenCode and Copilot it is simulated only. The other
  tools do not report the caller, so there it relies on instructions. The work
  item id in the path can hint at the topic.
- `sync` never overwrites a file it did not generate. The one exception: a
  `.claude/settings.json` holding only `permissions` keeps them and gets the
  hooks and deny rules added. If yours holds anything else, move your settings to
  `.claude/settings.local.json`; until then you get neither.

## Hook contract

Each script in `hooks/` reads JSON on stdin and writes JSON on stdout:

```
in:  { "event": "pre-shell|pre-read|pre-write|post-write", "cwd", "agent"?, "command"?, "shell"?, "paths"?, "deletes"? }
out: { "decision": "allow|warn|block", "reason"? }     exit code 2 when blocking
```

`hooks/run.mjs` translates each tool's payload to this and back;
`hooks/opencode.mjs` does the same for OpenCode, which runs plugins.

For Claude Code a block is a JSON `permissionDecision: "deny"`
(https://code.claude.com/docs/en/hooks#pretooluse-decision-control), which also
works through PowerShell; outside Windows it exits 2 as well.
