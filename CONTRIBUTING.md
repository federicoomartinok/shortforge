# Contributing

## Setup

```sh
npm ci
npm run setup   # enables the git hooks that run the privacy scanner
npm test
```

## Pull requests

Every change goes through a branch and a pull request; do not commit to `main`.
Fill in the template: what changes, why, how it was tested. These checks must
pass: `tests`, `privacy-scan`, `sync-check`, `evals`. The `render` job uploads the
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
