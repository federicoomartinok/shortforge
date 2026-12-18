# Review guide

For anyone reviewing a pull request to ShortForge, person or agent. The general
rules (what a finding is, rounds, test changes) are in
[`roles/reviewer.md`](roles/reviewer.md) and apply too.

## GRAVE: blocks the merge

- **Private data leaks:** a name, email, handle, channel id, local path, key or
  token in the repository, a log or printed output. The repository is public.
- **Publishing without approval:** anything that sends, posts, uploads or makes
  a video public without the human's OK, or that widens what `auto` or a guard
  allows.
- **Broken install or first use:** `npm ci`, `shortforge init`, `sync`,
  `doctor` or the demo fails on a clean machine, on Linux or Windows.
- **Altered colors or audio:** the rendered video's colors, color tags, voice,
  timing or loudness change without the description saying so.
- **Weakened tests:** a test or eval case deleted, skipped or loosened to get a
  run to pass, or a test change the "Test changes" section does not explain.

## Evidence

Every finding names `file:line` and what fails: the input or state, and the
wrong result. Without that it is not a finding.

## Skip

- What CI already decides: `privacy-scan` (generic patterns, AI trailers, the
  "Test changes" heading), `sync-check` (generated files and their snapshot) and
  `evals`. CI has no private deny list, so a personal name or handle is still
  yours to catch, and so is what a "Test changes" section actually says.
- The contents of lockfiles. A dependency change is reviewed in `package.json`.

## Minor findings

At most five, the ones that matter most. No style or taste.
