---
name: measure
description: Import a video's metrics, report on them and turn them into lessons for the next idea. Use after a video has been published for a few days.
license: Apache-2.0
metadata:
  step: measured
---

# Measure

**Goal:** `work/<id>/insights.json` and a line in `memory/lessons.md`.
**Why:** the next idea should start from what viewers did.

1. Ask the human for an export from the platform. Run
   `shortforge metrics import <file>`; see https://github.com/federicoomartinok/shortforge/blob/main/docs/metrics.md for the options.
2. Run `shortforge report`.
3. Compare each video with the `hypothesis` in its `idea.json`. Write
   `insights.json` (`schemas/insights.schema.json`): `verdict`, `evidence` with
   figures taken from `metrics.json`, and short `lessons`.
4. Run `shortforge metrics learn <id>`.

A figure that is not in `metrics.json` does not exist: never estimate it. One
video rarely proves anything, so say `inconclusive` when the data is thin.

Reading only: nothing is changed on any platform.

**Done when:** `shortforge check` passes and the state is `measured`.
