---
name: impeccable-audit
description: Use when the user wants a technical frontend audit (accessibility, performance, theming, responsive, implementation integrity) with scores. Loads the audit playbook from this skill folder. Scripts from the upstream repo are intentionally not installed.
---

# Impeccable Audit (text-only install)

Follow [reference/audit.md](reference/audit.md).

Local rules for this installation:

- Do not run `npx`, bundled scripts, detectors, live servers, or browser automation. They were not copied, by user's decision.
- Audit from source code, CSS, and any screenshots or metrics the user provides.
- If a dimension normally needs a rendered page or detector, mark the evidence as not run instead of inventing findings.
- Do not persist reports with upstream scripts. Deliver the audit in chat; only write files if the user explicitly asks.
