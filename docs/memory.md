# Memory

[Back to the README](../README.md)

An agent forgets what happened when a session ends, when you switch tools, or
when a long conversation is shortened to save space. ShortForge gives your
project a place for what matters (decisions, pending tasks, lessons, discarded
ideas), in Markdown, a plain text format. The agents are asked to write those
notes; no command or hook does it for them. Any tool can read those files, and so can you.
If a note and an agent's memory disagree, the note wins.

```mermaid
flowchart LR
  AG["Any agent,<br/>any tool"] <--> MD[("memory/<br/>text notes")]
  AG <--> ST[("work/<br/>progress of each video")]
  YOU["You"] --> MD
  YOU -. optional .-> OB["Obsidian app"]
  OB <-.-> MD
```

## Using Obsidian (optional)

[Obsidian](https://obsidian.md) is a free app for browsing folders of text notes.

```sh
shortforge init --memory obsidian
```

Use it the first time you run `init` in a project. `init` never overwrites
files, so notes that already exist stay without links.

This creates notes that link to each other with `[[note-name]]` links, the syntax
Obsidian uses. For example, `[[decisions]]` points to the note called
`decisions`. Open your project folder in Obsidian (it calls that a "vault") to
jump between notes, see them as a graph and correct them by hand. Without
Obsidian, those links are just plain text and everything else works the same.

A plain `shortforge init` creates a simple `memory/` folder without links.
