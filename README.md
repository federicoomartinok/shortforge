<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo.dark.svg">
    <img src="assets/brand/logo.svg" alt="ShortForge" width="360">
  </picture>
</h1>

Make short vertical videos with AI agents, and keep the final say.

[![CI](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/federicoomartinok/shortforge/actions/workflows/ci.yml?query=branch%3Amain)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Leer en español](README.es.md)

ShortForge lets an AI agent research, script and build a short video for you.
You pick the idea. Nothing is published until you say OK, unless you set an
action to [`auto`](docs/how-it-works.md#approving-a-video) yourself.

<p align="center">
  <img src="assets/demo/planet-short.gif" alt="The demo video: a blue planet on a dark background under the figure 5,400 mph" width="300">
  <img src="assets/diagrams/gif/video-flow.gif" alt="One video, end to end: research with a source for every fact; you pick the idea; script and render; you see a first frame before the other videos are made; checks and blind QA; you approve, and without your OK nothing goes out; publishing from your browser after your yes." width="350">
</p>

[Watch the demo with sound][demo-video] (15 s, made by ShortForge; the planet is an artist's impression).

## Get started

You need [Node.js](https://nodejs.org) 22+ and [FFmpeg](docs/getting-started.md#install) 6+.

```sh
git clone https://github.com/federicoomartinok/shortforge
cd shortforge
npm ci
```

Open the folder in your AI tool, such as Claude Code or Codex, and say:

> I have this idea and want to make these shorts: …

The agent sets up your channel and asks what it needs. When you ask for several
videos, it shows you a frame of the first one before it makes the rest. It asks
before it installs anything.
For photos, clips, music or a large number, it draws with
[shorts-engine](docs/render-plan.md#the-other-engine-shorts-engine).

With Codex, first type `/hooks` and trust the ShortForge hooks.

## Learn more

- [What ShortForge is](docs/overview.md)
- [Quick start, step by step](docs/quick-start.md)
- [Getting started: install and commands](docs/getting-started.md)
- [How it works](docs/how-it-works.md)
- [Who does what](docs/roles-and-tools.md)
- [Publishing](docs/publishing.md)
- [Supported tools](docs/compatibility.md)
- [How changes are made](docs/how-changes-are-made.md)
- [All docs](docs/all-docs.md)

[Contributing](CONTRIBUTING.md) · [License](LICENSE)

<!-- The demo video address lives only here. -->
[demo-video]: ../../releases/download/v0.1.0/planet-short.mp4
