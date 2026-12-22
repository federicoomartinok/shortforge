# What ShortForge is

[Back to the README](../README.md)

- **What it does:** AI agents (assistants that read files and run commands)
  research with sources, write the script and build the video. You pick the idea,
  and [you approve the video](how-it-works.md#approving-a-video) by saying
  OK; `shortforge approve` records it with the video's hash.
- **Who it is for:** people who use an AI coding tool; the agent can type the
  commands.
- **Any tool, any model:** the instructions are plain text files. Ready-made setup
  exists for [some tools](compatibility.md) so far.
- **One agent is enough:** it can do every step. A program that coordinates
  several agents, such as Orca, is optional.

> **Early:** publishing needs your confirmation in the browser. ShortForge can read
> [statistics](metrics.md) and sort [comments](comments.md) from files
> you export, and draft answers for you to send.

<img src="../assets/diagrams/video-flow.svg" alt="One video end to end, in seven steps: research, you pick the idea, script and render, you see a first frame before the other videos are made, checks and blind QA, you approve, and publishing from your browser after your yes." width="340">

Words in the picture: **render** means building the video, and **blind QA** is a
review by an agent that never saw the script. **Drawings or licensed images** are
what the agent prepares for each scene, without asking you for any. **Safe area**
is the part of the screen the app's buttons do not cover. In the second color are
your turns; the first frame one (step 4) applies when you ask for several videos.
Before you approve, the agent writes the **posts** (titles and texts
for the networks you named), and your OK covers them too. A failed check or review
means fixing the source and rendering again. After publishing, you can have the
video measured from the figures you export.
