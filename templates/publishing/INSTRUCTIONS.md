# Publishing queue

The channel's own rules for publishing. The `publish-assist` skill reads this
before each publication: it can hold a video back or add a step, never replace
the approved packet (`shortforge publish-plan`). Only the approved
`work/<id>/out/video.mp4` is uploaded: the approval does not cover version files.
The human fills in the rules and decides every exception.

Folders by state: a video's folder moves `1-to-review/` -> `2-approved/` ->
`3-uploaded/`. Each holds `variants.json` and the texts
(see `_template/`). `STATUS.md` shows where each one is (`node scripts/status.mjs --write`).

## Rules by network

Fill in once; change one only with a dated line in `memory/decisions.md`.

| Network | Visibility | Labels and settings | Account |
|---|---|---|---|
| YouTube | private or scheduled | never "made for kids"; "altered or synthetic content": yes, if it applies | your channel |
| TikTok | (public direct or draft) | AI-generated content label on | your account |
| Facebook | (page or draft) | publish on the page, never on a personal profile | your page |
| Instagram | (draft or schedule) | | your account |

## Schedule

One row per slot. Times are in your time zone: ______.

| Day | Time | Video id | Network | Version file | Status |
|---|---|---|---|---|---|
| Mon | 18:00 | `example-id` | YouTube | `example-id.mp4` | waiting |

## Exceptions

Only the human adds a line here. Date, what changes, why.

- (none)

## Expiry

A video that cannot go out after a date (a news hook, an event). The agent does
not publish it past that date; it tells the human instead.

| Video id | Do not publish after | Reason |
|---|---|---|
| `example-id` | YYYY-MM-DD | |

## Block per video

Copy for each video. The texts that get published are the approved publish
plan's; if these differ, the agent stops and asks. It asks before the final
"Schedule" or "Publish" button.

```
### example-id
- Title:
- Description:
- Hashtags:
- Other versions (by hand; not covered by the approval): see variants.json
- When:
- Pinned comment (post it right after publishing, then pin it):
- AI label / altered content: yes / no
```

## After publishing

Record each upload with its link or id through `shortforge publish-log`, move the
folder to `3-uploaded/`, and update `STATUS.md`.
