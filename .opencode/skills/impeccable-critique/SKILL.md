---
name: impeccable-critique
description: Use when the user wants a UX/design critique of a frontend interface with heuristic scoring. Loads the critique playbook and rubric from this skill folder. Scripts from the upstream repo are intentionally not installed.
---

# Impeccable Critique (text-only install)

Follow [reference/critique.md](reference/critique.md) and score with [reference/critique-rubric.md](reference/critique-rubric.md).

Local rules for this installation:

- Do not run `npx`, bundled scripts, detectors, live servers, or browser automation. They were not copied, by user's decision.
- Work from source files and any screenshots the user provides.
- Because the automated detector is unavailable, say so in Run Notes and treat the run as a manual review. Do not claim detector findings.
- Do not persist snapshots with upstream scripts. Deliver the critique in chat; only write files if the user explicitly asks.
