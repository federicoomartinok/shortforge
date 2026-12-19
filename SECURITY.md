# Security policy

ShortForge produces videos and, only after a person approves them, helps
publish. The parts that matter most for security are the approval gate, the
hooks that guard it, the stored connections (OS keychain or
[explicitly enabled file storage](docs/connectors/README.md)) and the CI workflows.

## Reporting a vulnerability

Please report it privately through GitHub: **Security > Report a vulnerability**
on this repository. Do not open a public issue or pull request for a
vulnerability, and do not include working exploit details in public places.
Expect an answer within a few days.

## What is in scope

- Ways to publish, reply or change the publishing policy without a person's
  approval (`approval.json`, `channel/policy.yaml`, the action logs).
- Ways to read or leak the stored tokens.
- Ways for content from outside (web pages, comments, files) to make an agent
  act against the rules in `AGENTS.md`.
- Workflow changes that expose a secret or write access to a pull request from
  a fork.

The hooks are a guardrail, not a security boundary (see `docs/support.md`): a
program of one's own running as the same user gets around them. A report that
needs that is a documentation matter, not a vulnerability, but is still welcome.
