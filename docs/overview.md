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

<img src="../assets/diagrams/video-flow.svg" alt="One video end to end, in twelve steps: idea, research, you pick the idea, script, visuals, render, check, blind QA, posts for your chosen networks, you approve the video and posts, publishing in your browser after your yes, and measuring from the figures you export." width="720">

Words in the picture: **orchestrator** is the role that moves the work from step
to step. **Render** means building the video. **Blind QA** is a review by an agent
that never saw the script. **Visuals** are the drawings or licensed images the
agent prepares for each scene, without asking you for any. **Posts** are the
titles and texts for each network. **Safe area** is the part of the screen the app's
buttons do not cover, and **loudness** is how loud it sounds. At a **human gate**
the agent is told to wait for you.
