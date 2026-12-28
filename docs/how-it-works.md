# How it works

[Back to the README](../README.md)

An **AI agent** is an assistant that can read files and run commands on your
computer to finish a task. ShortForge gives agents a way of working that ends in
a short vertical video.

## Roles and gates

Two ideas matter here:

- A **role** is a job description for an agent: what it does, what it may read and
  what it must hand back. There are nine. Four make a video: `orchestrator`
  (moves the work along), `researcher`, `scriptwriter` and `blind-qa`. The rest
  help when you want them: `pre-qa`, `reviewer`, `social-manager`, `analyst` and
  `community`.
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
  Q -- passes --> G2{{"Human gate 2<br/>you say OK, shortforge approve records it"}}
  G2 -.-> N["You publish from your browser with the agent<br/>then measure"]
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
  H-->>O: says OK to this exact video; the orchestrator runs shortforge approve
```

Your approval records a **hash** of the video: a fingerprint of the file. If the
video changes afterwards, the approval stops counting.

## Approving a video

Watch the finished video. Then tell the orchestrator "OK" for that video. It
runs, from the project folder:

```sh
shortforge approve <id> --by "your name"
```

It writes `work/<id>/approval.json`: who said OK, when, and the **sha1 and sha256
of the video file** (and of `publish-plan.json`, when there is one). There is no
key and no terminal prompt. Approval covers the posts' networks in the plan,
or the networks in `idea.json` if there is no plan. An explicit list such as
`--platforms "youtube,tiktok"` takes priority and is required if neither file
names a network. A new or changed plan needs fresh approval.

- It refuses a silent draft, a demonstration with tones in place of a voice, any
  video that does not pass the checks, and a video without a passing
  blind QA of its own: render again, review again.
- `shortforge check` compares the recorded hashes with `out/video.mp4`: if the
  video changes after your OK, the approval stops counting and you approve again.
- `approval.json` is never written by hand: the hook blocks it in the tools that
  run hooks, and `AGENTS.md` tells agents to run `approve` only right after your
  OK to that exact video.

**Known gap.** Nothing proves who said OK: `approve` trusts the agent that runs
it, and the approval file is not signed. The hashes only prove it is the same
video. Keep an eye on what the orchestrator reports. See
[tool support](support.md#known-gaps).

**Publishing.** Nothing is published without your approval. The one exception: an
action you set to `auto` in `channel/policy.yaml`. The default is `approve`.
`auto` skips only your approval: the checks, a passing blind QA of that exact
video and the other conditions still apply. The recommended way to publish is
from each network's own website, with the agent helping and your approval (the
`publish-assist` skill). An API connector for YouTube is optional and has never
been tried against the real API. See [connectors](connectors/README.md).

An agent working alone saves its progress and asks you after the number of
steps in a row set by `limits.maxTurns` in `shortforge.config.yaml`, and stops
at the other caps there. These are instructions it is given; no code counts
turns or cost. See [harness rules](harness.md).

## Why it works this way

Many "automatic video" tools turn a topic into a clip with one command: nobody
checks the facts, nobody approves it, and it only works with one company's AI.
ShortForge does the opposite:

- **Sourced facts.** No source, no claim.
- **You stay in charge.** Nothing moves on without your OK, recorded for one
  exact video ([what that guarantees](#approving-a-video)).
- **Not tied to one tool.** The instructions are plain text files.
- **Not tied to one AI model.** Roles ask for a size (`small`, `medium` or
  `large`), and you decide which model each size means.
- **Progress is saved in files.** You can stop and continue later, even with a
  different tool.
