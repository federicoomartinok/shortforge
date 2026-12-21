# Contributing

## Setup

```sh
npm ci
npm run setup   # enables the git hooks that run the privacy scanner
npm test
node cli/index.mjs sync --tool claude   # Claude Code: the skills and subagents
```

The guard hooks for Claude Code and Codex come with the clone
(`.claude/settings.json`, with its deny rules, and `.codex/hooks.json`), so they
hold while you develop too. After changing what `sync` writes there, run `sync`
and commit both.

## How much to check

- Try what you changed once, and run the whole suite (`npm test`) once, at the
  end.
- Do not measure, or run again what already passed and has not changed since,
  unless someone asks.
- Do what was asked. List anything else you noticed separately, without doing it.
- For a risky change (a `high` path under [Risk tiers](#risk-tiers), or anything
  that can publish, delete or loosen a guard), check everything it needs: the
  limits above are no reason to skip a proof.
- This section does not replace the
  [verify skill](.claude/skills/verify/SKILL.md) where it applies, medium-risk
  changes included.

## Pull requests

Every change goes through a branch and a pull request; do not commit to `main`.
Fill in the template: what changes, why, how it was tested. These checks must
pass: `tests`, `tests-windows`, `privacy-scan`, `sync-check`, `evals`, `render`.
`tests-windows` runs the suite on Windows. The `render` job uploads the
demo video as a workflow artifact; never commit rendered media. The one
exception is the demo GIF in the README.

A review gets at most two rounds of fixes. If findings remain after that, the
repository owner decides whether to merge, keep working or close.

A **pull request** is a proposal to merge your work into the main version.
**CI** means the automatic checks that run on it.

```mermaid
flowchart LR
  B["Your branch"] --> P["Pull request"] --> CI{"Checks pass?"}
  CI -- no --> F["Fix"]
  CI -- yes --> RV{"Review<br/>found problems?"}
  RV -- "yes, up to 2 rounds" --> F
  F --> P
  RV -- no --> M["Merge"]
```

### Tests

Never edit, delete, skip or weaken a test to make a run pass: fix the code. If a
test is wrong, change it with the reason. A pull request that touches `test/` or `evals/`
must have a "Test changes" section in its description (the template has one);
CI's `privacy-scan` job fails without it. It cannot tell a weakened test from a
fixed one, so the reviewer reads every test change.

### What CI runs

A pull request that changes only the documents listed in
`scripts/classify-changes.mjs` takes the short path: `privacy-scan`,
`sync-check`, the tests that read those documents and the README diagram check.
`evals`, `render` and the two test suites are skipped. So is the same work on a
push to `main`, which only takes pull requests that are up to date with it.
Anything else runs everything, and so does a manual run of the `ci` workflow or
a failure of the job that decides (`changes`).

The list is closed: a document that the program or a skill points to, or that is
not on it, runs everything. To add one, add it to `DOCS`; a test that reads it
must be in `DOC_TESTS`, needs only Node, and `test/classify-changes.test.mjs`
checks both. CI runs the base branch's copy of the script.

The suite runs in parts filled by `scripts/ci-tests.mjs` from the times in
`scripts/test-seconds.json`. A new test file runs without an entry; add or
update times when one part is much slower than the others.

### Risk tiers

CI's `risk-label` job classifies each pull request by the paths it changes,
with [`.github/review-policy.yml`](.github/review-policy.yml) and
`scripts/risk-tier.mjs`, writes one line to the job summary and labels the PR
`risk:high`, `risk:medium` or `risk:low`. A PR takes the tier of its riskiest
file. The tier is advisory: branch protection does not read it, `risk-label` is
not a required check, and a PR from a fork, whose token cannot label, only gets
the summary line.

`risk-label` is the only job with a write permission (`pull-requests: write`),
so it runs nothing from the PR: it checks out the base commit with
`persist-credentials: false`, installs nothing (the classifier uses only Node),
takes the changed files from the GitHub API and runs the **base branch's**
classifier and policy. A PR cannot change how it is classified; a change to
either file applies from the next PR, and a PR that touches them is always high
(`test/risk-tier.test.mjs` checks both, and that no other job can write). The
other jobs run the PR's code with read-only permissions and keep no token on
disk. The workflow file itself still comes from the PR, as GitHub runs
`pull_request` workflows; that is why `.github/workflows/` is high.

| Tier | Paths | Merges with |
|---|---|---|
| high | `providers/social/`, connector, schedule, publish and reply code, `hooks/`, approval (`approve`, `check.mjs`, which holds the approval and credential checks), `providers/redact.mjs`, `cli/lib/comments.mjs`, `roles/`, `REVIEW.md`, the verify skill, `package.json`, `package-lock.json`, `.github/workflows/`, `.github/actions/`, the CI classifier, test runner and its times, `scripts/verify-ci-debs.sh`, `scripts/install-ci-ffmpeg.sh`, the review policy and its classifier, `LICENSE`, `THIRD_PARTY.md`, `.privacy-allowlist.json` | the owner's OK, besides a reviewer pass and green CI |
| medium | anything else, the default | a reviewer pass with no `GRAVE` findings and green CI |
| low | `docs/`, the READMEs, `assets/diagrams/`, and new tests or eval cases only | a reviewer pass with no `GRAVE` findings and green CI |

Low and medium need the same today; the difference is how closely to read. An
edited or deleted test is medium: it can weaken a guard. If you have the Claude
GitHub app, Claude Approvals (beta) can hold the same policy as a required
check; nothing here depends on it.

**Approve again only when the intent or the shape changes.** A PR only brought
up to date with `main`, or one that fixes exactly what review asked, needs no
new approval or new review round. New scope, a new file in a high path, or a
different approach does.

### Reviewing

The `reviewer` role ([`roles/reviewer.md`](roles/reviewer.md)) holds the rules,
for an agent or a person:

- each finding is a problem this change brings, marked `GRAVE` (blocks) or
  `minor`, with the file, the line and what fails;
- no nits, and no pre-existing problems as blocking;
- a repeated problem is one finding: the pattern and where it occurs;
- later rounds look only at what is new, and do not reopen closed findings.

What is `GRAVE` in this repository, and what to skip: [`REVIEW.md`](REVIEW.md).
To prove a change works from a clean clone, follow
[the verify skill](.claude/skills/verify/SKILL.md).

### Evals from real outcomes

An eval case records something that went wrong, not a reviewer's opinion. Build
it from a line in `memory/lessons.md` or from a logged failure (a
`shortforge audit` finding, a failed or unknown line in `actions.log`, a QA
rejection, a revert):

```sh
shortforge eval new --from-lesson 12 --summary "Opening lines need a concrete figure."
shortforge eval new hook-figure --from-lesson 2026-11-02 --summary "..."   # by the entry's date
```

The lesson's text is **not copied** into the case: `memory/` can hold what a
channel keeps to itself, and eval cases are committed. `source.lesson` points
to the entry (file, date, line) and `source.summary` is the one neutral
sentence you write; read it before committing. The case starts as a known gap,
and `eval --offline` fails it until `source.happened` (what happened) and
`source.cause` (what caused it) are written, also in your words. Then build the trap in `work/`; a
case can run `"command": "audit"` with the log lines in `"actions"`. Once a check
or `audit` stops it, drop `knownGap`.

The outer loop that feeds this: [harness](docs/harness.md#the-outer-loop).

## Rules

- Code, skills and docs are in English (`README.es.md` and its diagrams are
  the exception).
- Diagrams and the demo GIF are generated: edit the script, then
  `npm run diagrams` or `npm run demo:gif`. Diagram specs are in
  `assets/diagrams/src/`; after changing one, also remake the GIFs with
  `npm run diagrams:gif` (see `scripts/diagrams/capture-gif.mjs`).
- Skills use only the six Agent Skills frontmatter fields.
- A rule in `AGENTS.md` that names a control needs a probe in `test/rules.test.mjs`.
- A guard needs a test in both directions: it blocks the bad case and allows the
  good one.
- If generator output changes on purpose: `npm run snapshot -- --update`.
- Keep dependencies minimal and `AGENTS.md` under 200 lines.
- Commits must not carry AI co-author trailers (`Co-Authored-By:` naming Claude,
  Anthropic or another assistant); CI and the commit-msg hook reject them.

## Privacy

Nothing personal goes in: no names, emails, handles, channel ids, local paths,
keys or third-party media. Use the fictional demo channel.

- The pre-commit and commit-msg hooks scan for generic patterns. Do not skip them.
- To also block your own terms, list them (one per line) in a file outside the
  repository and point `SHORTFORGE_DENYLIST` at it. The default location is
  `../shortforge-privado/deny.txt`. Never commit that file.
- Media files need an entry in `.privacy-allowlist.json`:
  `{ "path": "...", "license": "CC0-1.0", "source": "..." }`.
- Links inside the repository are relative. The only full repository URL is the
  one `git clone` needs; `.privacy-allowlist.json` exempts exactly that URL from
  the deny list (`{ "exact": "https://...", "reason": "..." }`). Do not add
  broader entries.
- Check your git author email too: it is public in every commit.
