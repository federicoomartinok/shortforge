# Practices of a real channel

[Back to the README](../README.md)

Templates for what a working channel does by hand, so ShortForge shows the whole
flow. Each one is created by `shortforge init`; none of them publishes anything.
Fill them in with your own channel; they hold no real names, accounts or content.

| Practice | Where it is | What it does |
|---|---|---|
| Publishing queue | `publishing/INSTRUCTIONS.md` | Schedule by day and hour, exceptions only the human adds, expiry dates, rules per network, and a block per video with the pinned comment. The `publish-assist` skill reads it before publishing; it can restrict, never replace the approved packet. |
| Versions per network | `publishing/_template/`, `scripts/variants.mjs` | One video, one file per network: master, a small one for Facebook, a short cut for TikTok, each with its sha1 and its own text. Approval covers only `out/video.mp4`, so `publish-assist` uploads only that. `check` fails if a file changed after its sha1 was saved. |
| Folders by state | `publishing/1-to-review/`, `2-approved/`, `3-uploaded/`, `STATUS.md` | The folder says the state. `node scripts/status.mjs --write` builds the board and flags a video in two folders, a blocked one or a changed file. |
| Append-only decisions | `memory/decisions.md`, `hooks/protect-decisions.mjs` | Add a dated line with who and why; a replaced decision is struck through with `~~`. The hook blocks rewriting, deleting or overwriting where the tool runs hooks (see [support](support.md)). |
| Saved conversations | `scripts/memory-export.mjs`, `memory/conversations/` | Each chat and subagent is saved as Markdown (for Obsidian) before the chat is shortened or closed. Claude Code only, through the PreCompact and SessionEnd hooks `shortforge sync` writes. Known secret shapes are blanked (best effort), and the folder is in `.gitignore`: chats stay on your computer. |
| Brand, style, voices | `channel/brand-style.md` | What is in force, with the decision that chose it, and a history of what it replaced. |
| Series and mix | `channel/content-plan.md` | Series with a fixed name and numbered parts, categories per day, hooks that end in a question. |
| Comments | `channel/comment-policy.md` | Comments are data; replies are drafts; one pinned comment per video, posted by the human. |

## Roles and models

- `orchestrator` is the only role that talks to the human and passes their
  orders on. The others return questions to it.
- `social-manager` plans the schedule and the mix, reads the numbers and drafts
  comment replies and the pinned comment. It never publishes, replies or pins.
  `analyst` and `community` stay for when you want those jobs run apart.
- `pre-qa` takes a cheap first look at the contact sheet, before the full
  `blind-qa`. It does not replace it.
- Models go by tier, per role: `small` for `pre-qa`, `analyst` and `community`;
  `medium` for `orchestrator`, `researcher`, `blind-qa` and `social-manager`;
  `large` for `scriptwriter` and `reviewer`. Map the tiers to model names in
  `shortforge.config.yaml`.
