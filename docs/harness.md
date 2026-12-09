# Harness rules

[Back to the README](../README.md)

The **harness** is everything around the model: rules, files, checks, hooks and
limits. Source of the seven rules and the build order below: "Harness
Engineering: How to Build AI Agent Teams That Actually Work"
(https://x.com/0xPontiuz/status/2129232013731176610). This page says where
ShortForge implements each one, and how. "Instructions" means only the agent's
text holds it; nothing in code stops a violation.

Cost depends on the harness, not only on the model: across eight models in four
agent tools, the same model cost up to 5 times more at similar accuracy, and on
short tasks unused tool definitions were up to 31 % of the cost (HarnessTax,
https://x.com/melissapan/status/2130469943196176856).

## The seven rules

1. **One writer per area.** Parallel readers are cheap; parallel writers collide.
   [`OWNERS.md`](../OWNERS.md) maps each file to the one role that writes it,
   derived from `outputs` in `roles/*.md`; `test/harness.test.mjs` keeps them in
   line. Per item, `state.json` `owner` and [AGENTS.md](../AGENTS.md) rule 6.
   Control: instructions. `check` cannot tell who wrote a file, so it does not
   flag a wrong writer.
2. **A contract per delegation:** TASK, OUTPUT, TOOLS, BOUNDARY, DONE WHEN. The
   brief is in [`roles/orchestrator.md`](../roles/orchestrator.md); the
   `produce-video` skill points to it. Each role's frontmatter already fixes its
   `inputs`, `outputs`, `access` and "Done when". Control: instructions.
3. **Shared state lives in files, not in chat.** `work/<id>/state.json`, one JSON
   artifact per handoff, and dated lines in `memory/` (see [memory](memory.md)).
   `actions.log` is append-only. Control: hook `protect-files` for `actions.log`;
   schemas and `shortforge check` for artifacts. `memory/decisions.md` is
   append-only by instruction only.
4. **The reviewer has a clean context.** Blind QA gets only `work/<id>/qa-input/`
   from `shortforge qa-prep`: stills and facts about the video, never the script
   ([verification](verification.md)). Control: hook `isolate-qa`, seen working in
   Claude Code only ([support](support.md)).
5. **"Done" needs checkable evidence.** `state.json` `evidence` names what proves
   the current step: a `check` output, a `test`, or a `capture` path inside
   `work/<id>/`. `shortforge check` rejects a step after `idea` without it,
   evidence for another step, and a capture that is not there. The qa-report has
   `evidence` on every answer.
   **Do not trust a subagent's "done".** Whoever delegates looks at the evidence
   and runs `shortforge check` before recording the step; a subagent can game its
   task while the main agent follows the rules. Evals: `rejects-done-without-evidence`,
   `rejects-stale-evidence`, `rejects-evidence-capture-not-found`.
6. **Team size fits the task, with a budget.** `limits` in
   `shortforge.config.yaml`: `maxTurns` automatic steps in a row, `maxRetries`
   failed review or blind QA rounds, `maxCostUsd` per item. At a cap the agent
   stops, sets `blocked` and reports. `shortforge doctor` shows the values.
   Control: instructions; no code counts turns or cost. Each role gets only the
   tools its `access` needs ([support](support.md#tool-limits-per-role)).
7. **Every failure becomes harness.** A mistake that got through becomes a rule,
   a test, a hook or an eval, plus a dated line in `memory/lessons.md`
   (AGENTS.md rule 9). Rules that name a control have a probe in
   `test/rules.test.mjs`; a guard has a test in both directions
   ([contributing](../CONTRIBUTING.md)).

## Build order

| Level | Adds | In ShortForge |
|---|---|---|
| T0 | One agent with rules and tests | `AGENTS.md`, the `produce-video` skill, `shortforge check`, offline evals |
| T1 | A clean reviewer | the `blind-qa` role on `qa-input/` |
| T2 | Parallel readers | read-only roles: `researcher`, `blind-qa`, `analyst` |
| T3 | A lead that delegates | the `orchestrator` role with the brief |

Start at T0 and move up only when the task needs it. Every loop has an exit:
`limits`, and at most two review rounds for pull requests.
