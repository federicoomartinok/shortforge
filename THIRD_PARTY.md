# Third-party components

ShortForge's own code is Apache-2.0. These components keep their own licenses.
This is a summary, not legal advice.

## Bundled in this repository

| Component | License | Notes |
|---|---|---|
| Inter font (`engine/fonts/Inter-Variable.ttf`) | [SIL OFL 1.1](engine/fonts/Inter-OFL.txt) | From [google/fonts](https://github.com/google/fonts/tree/main/ofl/inter). Unmodified. |

## Installed by npm

| Component | License | Notes |
|---|---|---|
| [`@napi-rs/canvas`](https://github.com/Brooooooklyn/canvas) | MIT | Prebuilt Skia (BSD-3-Clause). Draws the frames. |
| [`ffmpeg-static`](https://github.com/eugeneware/ffmpeg-static) | GPL-3.0-or-later | Downloads an FFmpeg binary when installed. |
| FFmpeg binary 6.1.1 | GPL v3 | Built with GPL parts, including libx264. |
| `ajv`, `ajv-formats`, `yaml` | MIT, MIT, ISC | Validation and parsing. |

### About the FFmpeg binary

- This repository does **not** contain or redistribute it. `npm install`
  downloads it from the `ffmpeg-static` releases. The builds come from
  [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) (Windows),
  [John Van Sickle](https://johnvansickle.com/ffmpeg/) (Linux),
  [evermeet.cx](https://evermeet.cx/ffmpeg/) and
  [osxexperts.net](https://osxexperts.net/) (macOS).
- ShortForge runs it as a separate program. Videos you make with it are not
  covered by the GPL.
- If you **distribute** the binary (for example in a container image or an
  installer), you must meet the GPL v3 terms, including offering its source.
- H.264 and AAC can be subject to patent licensing in some countries.
- To use your own FFmpeg instead, set `SHORTFORGE_FFMPEG` to its path.

## Optional local voice (`--tts kokoro`)

Not installed by default: `npm install kokoro-js`.

| Component | License | Notes |
|---|---|---|
| [`kokoro-js`](https://github.com/hexgrad/kokoro) | Apache-2.0 | Runs the model. |
| [Kokoro-82M weights and voices](https://huggingface.co/hexgrad/Kokoro-82M) ([ONNX](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX)) | Apache-2.0 | Downloaded on first use. Not gated, no account needed. |
| [`phonemizer`](https://github.com/xenova/phonemizer.js) | Apache-2.0 (declared) | Embeds [eSpeak NG](https://github.com/espeak-ng/espeak-ng), which is GPL-3.0. |
| `@huggingface/transformers`, `onnxruntime-node` | Apache-2.0, MIT | Inference. |

**Why the generated audio can be used:** the model card states Apache-licensed
weights meant for production use, trained on permissive or non-copyrighted audio.
Running GPL software (eSpeak NG turns text into phonemes) does not put its output
under the GPL.

**What to know:** the model card lists some CC BY datasets in its training data
(Koniwa, SIWIS). We have not independently verified the training data. If you
redistribute `kokoro-js` with its dependencies, the eSpeak NG GPL terms apply to
that distribution.

A synthetic voice may need to be disclosed on the platform where you publish.
