# How mistakes are caught

[Back to the README](../README.md)

Several layers look for mistakes, from the cheapest to the most careful:

- `shortforge check`: a command that tests the files, facts, approval and video.
- **Hooks**: small scripts that your AI tool runs before or after an action, to
  block it or warn you.
- **Blind QA** (quality assurance): a review by an agent that never saw the
  script.
- **Evals**: example cases that the checks must accept or reject.
- **CI**: automatic tests that run on every change to ShortForge.

```mermaid
flowchart TD
  subgraph local["While your video is made"]
    H["Hooks<br/>block risky actions"]
    C["shortforge check<br/>files, facts, approval, video"]
    Q["Blind QA<br/>review without the script"]
    H --> C --> Q
  end
  subgraph repo["When ShortForge itself is changed"]
    E["Evals<br/>examples the checks must<br/>accept or reject"]
    CI["CI<br/>automatic tests on every change"]
    E --> CI
  end
```

Two limits to know about. Hooks prevent accidents, but they are not a security
barrier: a determined command can get around them. And only in Claude Code is the
blind reviewer actually blocked from reading the script; other tools rely on the
instruction.

More on what each tool enforces: [tool support](support.md).
