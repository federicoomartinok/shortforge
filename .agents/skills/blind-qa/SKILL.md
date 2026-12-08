---
name: blind-qa
description: Review a contact sheet or rendered video without having seen the script, then verify its facts against the research. Use before asking the human for approval.
license: Apache-2.0
metadata:
  step: blind-qa
---

# Blind QA

**Why blind:** a reviewer who read the script fills the gaps from it. You must
see only what a viewer sees.

**Input:** the contact sheet or video frames in `work/<id>/out/`. In phase one of
the review do not open `script.json`, `idea.json` or `render-plan.json`. Never
play the file; look at frames.

## Phase one: as a viewer

Answer yes or no, with evidence (frame and what you see):

1. Is the topic clear from the first frame?
2. Is all text inside the platform safe area?
3. Do captions avoid covering faces or figures?
4. Is all text complete, with no broken accents or characters?
5. Can each text be read in the time it is shown?
6. After the last frame, can you say in one sentence what you learned?

## Phase two: facts

Now open `research.json`. Every claim you saw must match a verified fact.

## Output

`qa-report.json` (see `schemas/qa-report.schema.json`). Any blocking "no" means
`verdict: "fail"`. Report problems; do not fix them.

If there is no rendered output yet, say that QA cannot run. Do not review the
script as a substitute.
