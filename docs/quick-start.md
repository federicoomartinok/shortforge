# Quick start and first request

[Back to the README](../README.md)

## Say this to your agent

Get this repository (or ask your agent to), open its folder in your AI tool and
say:

> I have this idea and want to make these shorts: …

The agent creates your channel, asks what it needs in one message, and shows you
a first frame before making the rest. It is told to ask before installing
anything, and nothing is approved without you.

## Quick start

Needs [Node.js](https://nodejs.org) 20.12+, and
[FFmpeg](getting-started.md#install) 6+ (a free video program) to build
videos.

```sh
git clone https://github.com/federicoomartinok/shortforge
cd shortforge
npm ci
npm link
shortforge init --dir ../my-channel --tool "claude,codex"
```

On Windows, if PowerShell says running scripts is disabled, type `npm.cmd` and `shortforge.cmd` ([more](getting-started.md#install)).
With Codex, first start `codex` in the project folder, trust it, run `/hooks` and trust the ShortForge hooks: until then Codex skips them. A clone of this repository has hooks of its own, and Codex asks for the same approval there.

Then describe your channel in `my-channel/channel/profile.md`, open the folder in your AI tool and ask for a video.
`shortforge doctor` says what the project still needs.
You don't need to provide images. The agent draws each scene or finds a freely licensed image.
The default silent draft cannot be approved. [Record yourself with your phone](voice.md#record-yourself-with-your-phone) or [plug in a text-to-speech](voice.md#two-ways-to-bring-your-own-voice) first.
[Full guide and demo](getting-started.md).
