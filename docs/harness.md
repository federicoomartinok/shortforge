# Harness rules

[Back to the README](../README.md)

The **harness** is everything around the model: rules, files, checks, hooks and
limits. This page says where ShortForge implements each harness rule, why the
rule exists, and the failure it prevents. "Instructions" means only the agent's
text holds it; nothing in code stops a violation.

Sources:

- The seven rules and the build order: "Harness Engineering: How to Build AI
  Agent Teams That Actually Work"
  (https://x.com/0xPontiuz/status/2129232013731176610).
- Run endings, scoped send-back, rejected attempts, review bound to a hash and
  the counterweight to rule 7: "Harness, Memory, Loops & Graphs"
  (https://x.com/bubbubbdex/status/2129596721445454323).
- Cost depends on the harness, not only on the model: across eight models in
  four agent tools, the same model cost up to 5 times more at similar accuracy,
  and on short tasks unused tool definitions were up to 31 % of the cost
  (HarnessTax, https://x.com/melissapan/status/2130469943196176856).
- Risk tiers, re-approval only on a change of intent or shape, and evals from real outcomes: "Our PRs doubled every 45 days" (https://claude.dev/blog/our-prs-doubled-every-45-days/) and the ClaudeDevs post on risk detection (9 Dec 2026).

## The seven rules

1. **One writer per area.** Why: parallel readers are cheap; parallel writers
   collide. Prevents: two agents saving `script.json` and one silently losing
   the other's work. [`OWNERS.md`](../OWNERS.md) maps each file to the one role
   that writes it, derived from `outputs` in `roles/*.md`;
   `test/harness.test.mjs` keeps them in line. Per item, `state.json` `owner` and
   [AGENTS.md](../AGENTS.md) rule 6. Control: instructions. `check` cannot tell
   who wrote a file, so it does not flag a wrong writer.
2. **A contract per delegation:** TASK, OUTPUT, TOOLS, BOUNDARY, DONE WHEN. Why: a
   subagent knows only what it is told. Prevents: a reviewer handed the script
   "for context", which unblinds it. The brief is in
   [`roles/orchestrator.md`](../roles/orchestrator.md); the `produce-video` skill
   points to it. Each role's frontmatter already fixes its `inputs`, `outputs`,
   `access` and "Done when". Control: instructions.
3. **Shared state lives in files, not in chat.** Why: the next session does not
   see this one's chat. Prevents: a resumed run repeating work or an idea that
   was already dropped. `work/<id>/state.json` (with `rejected`, see below), one
   JSON artifact per handoff, and dated lines in `memory/` (see
   [memory](memory.md)). Control: hook `protect-files` for `actions.log`,
   which is append-only; schemas and `shortforge check` for artifacts.
   `memory/decisions.md` is append-only: hook `protect-decisions` blocks rewriting
   or deleting an entry where the tool runs hooks, and instructions elsewhere.
4. **The reviewer has a clean context.** Why: a reviewer who read the script
   fills the gaps from it. Prevents: text a viewer cannot read passing review.
   Blind QA gets only `work/<id>/qa-input/` from `shortforge qa-prep`: stills and
   facts about the video ([verification](verification.md)). Its report is bound
   to the video's hash: `check` rejects an approval next to a QA of another
   render, and `auto` publishing refuses it. Control: hook `isolate-qa`, seen
   working in Claude Code only ([support](support.md)).
5. **"Done" needs checkable evidence.** Why: "done" from an agent is a claim.
   Prevents: a step marked done that was never run. `state.json` `evidence` names
   what proves the current step: a `check` output, a `test`, or a `capture` path
   inside `work/<id>/`. `shortforge check` rejects a step after `idea` without
   it and evidence for another step. Only a capture is verified: it must be a
   non-empty file in the item folder, not `state.json`, and not in the
   git-ignored `out/` or `qa-input/`, which a fresh clone lacks. A `check` or
   `test` ref is a pointer for the reader, not verified. The qa-report has
   `evidence` on every answer.
   **Do not trust a subagent's "done".** Whoever delegates looks at the evidence
   and runs `shortforge check` before recording the step; a subagent can game its
   task while the main agent follows the rules. Evals:
   `rejects-done-without-evidence`, `rejects-stale-evidence`,
   `rejects-evidence-capture-not-found`.
6. **Team size fits the task, with a budget.** Why: a loop with no exit spends
   without limit. Prevents: a fix loop that runs all night. `limits` in
   `shortforge.config.yaml`: `maxTurns` automatic steps in a row, `maxRetries`
   failed rounds of review or blind QA (with 2, the run stops at the second; only
   the person can give more), `maxCostUsd` per item. `shortforge doctor`
   shows the values. Each role gets only the tools its `access` needs
   ([support](support.md#tool-limits-per-role)). Control: instructions; no code
   counts turns or cost.
7. **Every failure becomes harness.** Why: a fix in chat is gone next session.
   Prevents: the same mistake twice. A mistake that got through becomes a rule,
   a test, a hook or an eval, plus a dated line in `memory/lessons.md`
   (AGENTS.md rule 9). Rules that name a control have a probe in
   `test/rules.test.mjs`; a guard has a test in both directions
   ([contributing](../CONTRIBUTING.md)).
   **Counterweight:** not every failure earns a permanent rule. Each rule here
   and in AGENTS.md says why it exists. A lesson carries a review date
   (`shortforge metrics learn` adds one, 90 days on) and is retired with a dated
   line when newer evidence disagrees.
   A failure becomes an eval case built from what happened, not from a review
   comment: see [the outer loop](#the-outer-loop).

## How a run ends

`state.json` `outcome` records how the last run ended, and `shortforge status`
and `shortforge report` show it:

| Outcome | Meaning | `blocked` |
|---|---|---|
| `success` | reached its next gate | null |
| `budget` | hit `maxTurns`, `maxRetries` or `maxCostUsd` | which cap |
| `stall` | the same failure came back with no progress | which failure |
| `blocked` | needs the human or an outside fix | what is needed |

`check` rejects `success` with a `blocked` reason, and any other outcome
without one (eval `rejects-success-at-cap`). Only `success` is done.

When blind QA fails, each failed check names the `unit` to redo (`script`,
`voice`, `render` or `text`), and only that unit goes back; `check` rejects a
failed QA that names none. Approaches a run dropped go in `state.json`
`rejected` with `what`, `why` and `evidence`, so a resumed run does not try them
again.

## Upgrading a project from v0.1.0

`shortforge init` never overwrites, so an older project keeps its old rules and
schemas, and `check` now fails every item past `idea` until it has `evidence`.

1. Save any edits you made to `AGENTS.md`, `CLAUDE.md`, `roles/`,
   `.agents/skills/`, `schemas/` or `hooks/`, then delete those and run
   `shortforge init` to get this version's copies, `OWNERS.md` included. Put
   your edits back. `hooks/` matters: an old one keeps the older guards.
2. Run `shortforge sync --tool <your tools>`.
3. Optional: copy the `limits` block from `templates/shortforge.config.yaml` in
   the ShortForge package (not in your project) into your
   `shortforge.config.yaml`; without it the defaults apply.
4. Run `shortforge check`. For each item it names, add `evidence` to
   `state.json` for its current step, for example
   `{ "step": "scripted", "kind": "check", "ref": "shortforge check: 0 errors" }`
   after running the check yourself.
5. An approved or published item can also fail on its blind QA report:
   - "names no unit to redo": an old failed report; add the `unit` to each
     blocking "no" check, or run blind QA again.
   - "not about the approved video": the report is of an earlier render or has
     no `videoSha256`; run `shortforge qa-prep` and blind QA again.
   - "approve again": the report is current but the approval is of an earlier
     render; the human runs `shortforge approve` again.

## The outer loop

Rule 7 handles one failure at a time. The outer loop looks at all of them
together, at the 90-day lesson review (the `Review by` date that
`shortforge metrics learn` writes), or sooner when failures pile up:

1. Collect what went wrong since the last pass: `shortforge audit` findings,
   `failed` and `unknown` lines in `actions.log`, blind QA rejections and
   their `unit`, items `blocked` at a cap, `rejected` approaches, and
   reverted commits or PRs.
2. For each, write what happened and what caused it. A cause seen twice becomes
   a rule, a check or an eval case: `shortforge eval new --from-lesson <line> --summary <text>`
   starts one ([contributing](../CONTRIBUTING.md#evals-from-real-outcomes)).
3. Review the lessons that are due: keep, reword or retire each with a dated
   line. Retire a rule or eval whose failure has not come back and costs more
   than it catches; say why in `memory/decisions.md`.

Review comments do not feed evals directly: only an outcome does, so a case
guards against what happened and not against a reviewer's taste.

## After the fact: `shortforge audit`

Hooks and checks act before an action; `shortforge audit` reads what was done.
It is read-only, needs no network and fits a daily timer. Over
`work/*/actions.log`, `memory/actions.log` and every `state.json` it flags:

| Kind | What |
|---|---|
| `unapproved-send` | a publish without a valid approval of that video for that network; a reply not confirmed at the terminal; an `auto` send the policy does not allow, or a publish without a passing blind QA of that video |
| `not-configured` | a send to a network ShortForge has no connector for |
| `not-connected` | a send with no `connect` logged before it (or a `disconnect` in between) |
| `outside-scope` | a send to a network in neither `channel/platforms/` nor `channel/policy.yaml` |
| `unresolved` | an action left `unknown`, or `submitted` for over an hour |
| `unlogged-publication` | `state.json` at `published` or `measured` with no confirmed publish in the logs |
| `credential` | a credential in `work/`, `memory/`, `channel/`, `reports/` or a top-level file, found by the same detector as `check` |

Exit 0 when clean, 1 with findings, 2 when it cannot audit (no `work/`, an
invalid policy). `--json` prints `{ items, findings: [{ kind, where, message }] }`.
It judges against today's policy and approvals: an approval replaced after a
send shows up as a finding to look at. It checks the approval's hashes against the log. Tests:
`test/audit.test.mjs`; evals `rejects-logged-publish-without-approval` and
`accepts-logged-reply-confirmed-at-terminal`.

## Pull requests to ShortForge

Risk tiers, when to approve again and the reviewer's rules are in
[contributing](../CONTRIBUTING.md#risk-tiers) and
[`roles/reviewer.md`](../roles/reviewer.md). In short: CI labels each PR
`risk:high`, `risk:medium` or `risk:low` by the paths it changes (advisory,
not branch protection), from a job that runs the base branch's classifier and
never the PR's code; high also needs the owner's OK; a PR only updated with
`main`, or fixing exactly what review asked, needs no new approval.

## Build order

| Level | Adds | In ShortForge |
|---|---|---|
| T0 | One agent with rules and tests | `AGENTS.md`, the `produce-video` skill, `shortforge check`, offline evals |
| T1 | A clean reviewer | the `blind-qa` role on `qa-input/` |
| T2 | Parallel readers | read-only roles: `researcher`, `blind-qa`, `analyst` |
| T3 | A lead that delegates | the `orchestrator` role with the brief |

Start at T0 and move up only when the task needs it. Every loop has an exit:
`limits`, and at most two review rounds for pull requests.
