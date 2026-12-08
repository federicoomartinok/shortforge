# How it works

[Back to the README](../README.md)

An **AI agent** is an assistant that can read files and run commands on your
computer to finish a task. ShortForge gives agents a way of working that ends in
a short vertical video.

## Roles and gates

Two ideas matter here:

- A **role** is a job description for an agent: what it does, what it may read and
  what it must hand back. There are four: `orchestrator` (moves the work along),
  `researcher`, `scriptwriter` and `blind-qa`.
- A **human gate** is a point where the agent is told to stop until you decide.

**Render** means building the video file. **Blind QA** (quality assurance) is a
review by an agent that never saw the script, so it only notices what a viewer
would notice.

## The journey of one video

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

## Handoffs and schemas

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

## Approving a video

You create `work/<id>/approval.json` yourself. First get the hash of the video:

| System | Command, from your project folder |
|---|---|
| Windows (PowerShell) | `(Get-FileHash work/<id>/out/video.mp4).Hash.ToLower()` |
| macOS | `shasum -a 256 work/<id>/out/video.mp4` |
| Linux | `sha256sum work/<id>/out/video.mp4` |

Then write the file. All of these fields are required
([schema](../schemas/approval.schema.json)):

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
