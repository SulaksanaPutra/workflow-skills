# Blind Reviewer Gate & Verification Receipt Contract

## Why This Gate Exists
- **Workers cannot grade their own UI or acceptance work:** Unit tests (`jsdom` + mocked backends) cannot detect compiled CSS collisions, layout squishing, or misplaced shell elements, and a worker's own `[PASS]` summary carries confirmation bias.
- **Orchestrator paraphrasing causes drift:** Passing a summarized prompt drops edge cases and exact visual references. Both the Worker and the Reviewer must read the **verbatim** ticket file (`.verification/tickets/issue-<N>.md`).
- **Hard script enforcement prevents skipped gates:** `spec-tracker.mjs finish-ticket` refuses to push or merge (`[VERIFICATION_GATE_BLOCKED]`) unless `.verification/issue-<N>.json` exists, has `verdict: "PASS"`, matches the ticket branch's exact `HEAD` commit SHA, and (for `area:ui` tickets) references existing desktop and mobile PNG screenshots.

---

## Verification Receipt Schema (`.verification/issue-<N>.json`)

```json
{
  "issue": 72,
  "verdict": "PASS",
  "commitSha": "333733ee8dd36a76b2cf9a78d12a19eaae39141a",
  "reviewedAt": "2026-11-26T16:00:00Z",
  "checks": {
    "diffReviewed": true,
    "testsPassed": true,
    "buildPassed": true,
    "visualParity": "PASS",
    "overflowChecked": true
  },
  "screenshots": {
    "desktop": ".verification/screenshots/issue-72-desktop.png",
    "mobile": ".verification/screenshots/issue-72-mobile.png"
  },
  "notes": "Verified against verbatim acceptance criteria and prototype PNGs."
}
```

- **Non-UI tickets** (no `area:ui` label): `checks.visualParity` may be `"N/A"` and `screenshots` may be omitted.
- **UI tickets** (`area:ui` label): `checks.visualParity` must be `"PASS"`, `checks.overflowChecked` must be `true`, and both `screenshots.desktop` and `screenshots.mobile` must point to existing `.png` files on disk.

---

## Blind Antigravity Reviewer Prompt Template

Dispatch a fresh Antigravity subagent (`TypeName: "self"`, `Workspace: "inherit"`). **Never** include the Worker's self-report or summary in this prompt.

```text
Role: "Blind Reviewer #<N> [Native · <Model Family & Version> · <Effort>]"

You are an independent, blind Reviewer verifying GitHub Issue #<N> on branch `<ticket-branch>` (target dir: `<targetDir>`).
You have NOT seen the implementation worker's report—judge strictly from the artifacts below.

## Inputs to Inspect
1. Verbatim Ticket: `.verification/tickets/issue-<N>.md`
2. Code Diff: run `git diff <parent-branch>...HEAD` (in `<targetDir>`)
3. Governing Docs & Prototypes: every file listed under `## References` in the ticket (including `.stitch/*.png` or mockups if UI applies)
4. Live Browser Screenshots (when UI applies): capture or inspect desktop (`1280x800`) and mobile (`375x812`) screenshots in `.verification/screenshots/`

## Checklist
- [ ] Every Acceptance Criterion in the verbatim ticket is satisfied in the diff and tests.
- [ ] No unused exports, dead stubs, unwired UI controls, or raw HTML duplicates where shared primitives exist.
- [ ] (If UI applies) Live desktop & mobile screenshots match the prototype layout/placement without squished modals, clipped elements, or horizontal overflow (`scrollWidth <= innerWidth`).
- [ ] Typecheck, lint, tests, and build pass cleanly on current `HEAD`.

## Output Action
- Record `HEAD=$(git rev-parse HEAD)` in `<targetDir>`.
- Write `.verification/issue-<N>.json` (at repo root) with `verdict: "PASS"` or `"FAIL"`, `commitSha: HEAD`, `checks`, `screenshots` (if UI), and concise `notes` listing any exact gaps if `"FAIL"`.
- Never modify application source code or commit `.verification/`.
```

---

## Remediation Cap
- If the Reviewer writes `verdict: "FAIL"`, send the exact `notes` back to the Worker for a targeted fix on the ticket branch, re-capture screenshots, and re-run the blind Reviewer (new `commitSha`).
- **Cap at 2 automated remediation rounds.** If round 3 still fails, stop and present the exact gaps and screenshots to the user.
