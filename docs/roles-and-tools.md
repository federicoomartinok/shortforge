# Who does what, and one core for several tools

[Back to the README](../README.md)

## Who does what

Each step has its own job, from research to publishing.

<img src="../assets/diagrams/roles-cards.svg" alt="Seven numbered steps in order: research; you pick the idea from its verified facts; script and visuals; render and check; blind QA (a review without the script); your approval of the video and posts; and assisted publishing from your browser after your yes." width="720">

## One core, several tools

You edit one set of files, and the `shortforge sync` command writes what each AI
tool expects.

<img src="../assets/diagrams/architecture.svg" alt="The neutral core (rules, how-to guides, roles, file formats, safety scripts) goes through the sync command to your AI tool: Claude Code, Codex, Gemini CLI, Cursor, OpenCode, Devin or Windsurf, Copilot or, partly, Antigravity. Sources and memory notes feed the tool, which makes video.mp4; you approve it, then publish from your browser." width="830">
