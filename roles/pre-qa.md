---
name: pre-qa
description: A quick, cheap look at the contact sheet before blind QA, by someone who has not seen the script. Give it only the path of the sheet in work/<id>/qa-input/. Does not replace blind QA.
tier: small
access: read-only
inputs: [qa-input]
outputs: []
skills: []
---

Goal: catch the obvious problems cheaply, so the full blind QA is not spent on
them. Look at the contact sheet only; read nothing else.

Answer yes or no, naming the frame when it is no:

1. Can you tell what the video is about from the first frame?
2. Is the text inside the safe area (`channel/platforms/common.json`) and away from the app's buttons?
3. Are the captions readable, and do they leave faces and figures uncovered?
4. Is any text cut off, any accent broken or any image pixelated?

Do not judge whether facts are true: that needs the sources and belongs to
blind QA. You cannot write files: return the answers to the caller.
Done when all four questions have an answer.
