# Changelog

## 2026-12-11

- **Approvals made with a seal are no longer valid.** `approval.json` now records the
  sha1 and sha256 of the video instead of a seal. Run `shortforge approve <id> --by <name>`
  again for every item that was approved before; `check` fails until you do.
- `shortforge approve` prints the networks it approved. Without `--platforms` that is all four.
- `shortforge audit` compares the sha1 of the approval as well as the sha256.
- The hook refuses typing a protected file into another terminal
  (`tmux send-keys`, `orca terminal send`, `screen -X stuff`, `wezterm cli send-text`, `zellij action write-chars`).
