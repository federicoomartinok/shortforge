# How changes are made

[Back to the README](../README.md)

A change to ShortForge is prepared on a **branch** (a separate copy) and proposed
as a **pull request**. Automatic checks (**CI**, the required ones named in its
box; `risk-label` only labels how risky the change is and blocks nothing) and a
review come before the **merge** into the main version. Agents never edit,
skip or weaken a test to get a green run; a pull request that touches `test/` or `evals/`
must explain it in a "Test changes" section.

<img src="../assets/diagrams/pr-cycle.svg" alt="A change goes from a branch to a pull request, six required checks (tests, tests-windows, privacy-scan, sync-check, evals and render), a review and merge. Failed checks and review findings go to fixes, with at most two review rounds. A high-risk change also needs the owner's OK. A change to listed documents only takes a short path that skips evals, render and the full test suites." width="720">
