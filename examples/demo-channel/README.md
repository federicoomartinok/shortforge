# Demo channel

A fictional channel used to try the pipeline and to test `shortforge check`.
Nothing here belongs to a real account.

```sh
node cli/index.mjs check --dir examples/demo-channel
```

`work/tall-tree/` is the example for shorts-engine: pictures, a clip, a title, a large
number, a credit, a pause and music. From the ShortForge folder, `npm run demo:shorts`
draws its files and renders it. Its voice, `tts/tones.mjs`, is only tones,
so the video is a demonstration: `check` says so and `approve` refuses it.

`exports/` holds **synthetic** metrics and comments: every figure and comment was
made up for the demo. Try the read-only steps with them:

```sh
cd examples/demo-channel
node ../../cli/index.mjs metrics import exports/youtube-studio.csv --platform youtube --date 2026-01-20
node ../../cli/index.mjs metrics import exports/youtube-studio-next-week.csv --platform youtube --date 2026-01-27
node ../../cli/index.mjs metrics import exports/tiktok.json
node ../../cli/index.mjs report --until 2026-01-27
node ../../cli/index.mjs comments triage exports/comments.csv
```
