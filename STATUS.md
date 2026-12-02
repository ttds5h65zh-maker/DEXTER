# Status

Live URL (once GitHub Pages points at this branch): https://ttds5h65zh-maker.github.io/DEXTER/
Known-good commit before this hardening pass: `c048cef` (animations; last version the owner tested on a phone was earlier, `534c1ae`–`e2e2d1f`).

## Stage log
| Date | Stage | Result |
|---|---|---|
| 2026-12-02 | Docs: SPEC, ACCEPTANCE, ASSETS, CLAUDE | written |
| 2026-12-02 | Privacy: found MediaPipe 1.2.3 usage logger POSTing to `odml.pa.googleapis.com` after ~60 s; patched + CSP | see AC-50/51 |

## Acceptance results
_Filled in as checks run; every row is Passed, Failed or Not run, with evidence._

| ID | Result | Evidence |
|---|---|---|
| AC-50 | Passed (headless) | `node tests/e2e/network-audit.cjs 75` → 0 off-origin attempts (before patch: 1 × POST odml.pa.googleapis.com/v1/log) |
| AC-51 | Passed (headless) | same run: no CSP violations |
