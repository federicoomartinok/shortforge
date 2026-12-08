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
| `ajv`, `ajv-formats`, `yaml` | MIT, MIT, ISC | Validation and parsing. |

## Installed by you: FFmpeg

[FFmpeg](https://ffmpeg.org/legal.html) is **not** bundled, downloaded or
redistributed by ShortForge. You install it, and ShortForge runs it as a separate
program.

- Its license depends on the build: LGPL v2.1 or later, or GPL when it includes
  GPL parts such as libx264, which rendering here needs.
- Videos you make with it are not covered by those licenses.
- If you distribute FFmpeg yourself (for example in a container image), you must
  meet the license of your build.
- H.264 and AAC can be subject to patent licensing in some countries.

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
