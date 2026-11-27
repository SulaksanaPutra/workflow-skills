---
name: execute-spec
description: "Execute a GitHub Spec Issue and its sub-issues across dependency waves: manage issue assignment, GitHub Projects v2 Kanban status transitions, linked issue branches, sequential vs. parallel subagent execution, blind verification receipts before merging into the parent spec branch, and a human approval gate with a visual contact sheet before opening a Pull Request. Pipeline step 5 after /grill-with-docs, /ui-contract, /to-spec, and /to-tickets. Trigger on /execute-spec or whenever the user asks to execute, implement, or run a Spec Issue (e.g. 'execute #64', 'run spec #22', 'start the next spec')."
---

# Execute Spec

Coordinate the end-to-end execution of a **GitHub Spec Issue** and its open **sub-issues** across dependency waves while preventing silent product or UI drift.

`/grill-with-docs` → `/ui-contract` → `/to-spec` → `/to-tickets` → **`/execute-spec`**

## Division of Responsibility (Why Verification Is Split)

A worker that writes code and tests also carries confirmation bias toward its own interpretation—and unit tests (`jsdom` + mocked backends) cannot catch compiled CSS collisions, squished modals, or misplaced shell elements. Splitting execution from verification prevents both:

- **Parent Orchestrator (this session):** Runs [`scripts/spec-tracker.mjs`](./scripts/spec-tracker.mjs) to resolve wave order, upstream blockers, GitHub Projects v2 transitions, linked branches, worktree lifecycle, and `--no-ff` merges into `<parent-branch>`; dispatches Workers and Blind Reviewers; and stops for human approval with a **Visual Contact Sheet** before opening or merging the final PR.
- **Leaf Worker Subagents (`Workspace: "inherit"`):** Receive the **verbatim** ticket file (`.verification/tickets/issue-<N>.md`) rather than an orchestrator paraphrase. Implement, satisfy `Acceptance criteria` and `Definition of done` (including Playwright/browser checks for `area:ui` tickets), scrub scratch files, and commit cleanly on the ticket branch.
- **Blind Antigravity Reviewer Subagents (`Workspace: "inherit"`):** Inspect **only** the verbatim ticket, git diff, governing docs/prototypes, and live desktop (`1280x800`) + mobile (`375x812`) screenshots—never the Worker's self-report—and write `.verification/issue-<N>.json`. See [`references/reviewer-gate.md`](./references/reviewer-gate.md) for the exact prompt template and receipt schema.

## Branch & Worktree Rules

1. **Always `Workspace: "inherit"` on `invoke_subagent`:** External Antigravity worktrees (`share`/`branch`) persist after completion and clutter IDE Source Control.
2. **Sequential Wave (`1` ticket):** Zero worktrees. Check out the ticket branch in `.` off `<parent-branch>`, implement, review, and merge back.
3. **Parallel Wave (`2–3` tickets with disjoint write sets):** Use `start-ticket --parallel` for short-lived `.worktrees/issue-<num>` checkouts. Review and merge every ticket via `finish-ticket --worktree` **before** starting the next wave. Serialize overlapping file sets.

## Process

### 1. Plan Waves & Check Blockers

```bash
node "<skill-dir>/scripts/spec-tracker.mjs" plan [--spec <spec-number>]
```

- Omit `--spec` to auto-select the first unblocked open Spec Issue.
- **Upstream Blocker Gate:** If `isBlocked: true`, stop immediately, report the open blocker(s), and ask whether to execute the blocking Spec first.
- Inspect `waves[]`: verify any `parallel` wave touches non-overlapping files (cap concurrency at `3`). Track waves with `update_steps`.

### 2. Initialize Parent Spec Branch

```bash
node "<skill-dir>/scripts/spec-tracker.mjs" init-spec --spec <spec-number>
```

### 3. Execute & Blind-Review Waves Topologically

For each wave in order:

1. **Start Ticket (`start-ticket`):**
   - Sequential: `node "<skill-dir>/scripts/spec-tracker.mjs" start-ticket --issue <issue-number> --parent-branch <parent-branch>`
   - Parallel: add `--parallel` (spawns `.worktrees/issue-<num>`).
   - `start-ticket` writes `.verification/tickets/issue-<N>.md` (excluded via `.git/info/exclude`) and reports `ticketFile` and `isUiTicket`.
2. **Implement (Worker Subagent):**
   - Pass the `ticketFile` path so the Worker reads the **verbatim** ticket and `References` (never paraphrase requirements).
   - If the ticket adds or modifies database migrations and the repository defines a migration command (e.g., `db:push` or equivalent), apply pending migrations to the linked dev/test database before running E2E.
   - Ensure E2E tests are idempotent and clean up all test-created records and test users in teardown (`afterAll` / `globalTeardown`) so live dev/staging databases do not accumulate orphaned test data.
   - For `area:ui` tickets, the Worker runs live desktop (`1280x800`) + mobile (`375x812`) Playwright checks and saves screenshots to `.verification/screenshots/`.
3. **Blind Review Gate (`references/reviewer-gate.md`):**
   - Read [`references/reviewer-gate.md`](./references/reviewer-gate.md) and dispatch a fresh Antigravity Reviewer subagent with **zero Worker report** in context.
   - If `verdict: "FAIL"`, route the Reviewer's `notes` back to the Worker for a targeted fix and re-review (cap at **2** remediation rounds; if round 3 fails, stop and escalate to the user with the gaps and screenshots).
4. **Merge Ticket (`finish-ticket`):**
   - Sequential: `node "<skill-dir>/scripts/spec-tracker.mjs" finish-ticket --spec <spec-number> --issue <issue-number> --branch <ticket-branch> --parent-branch <parent-branch>`
   - Parallel: append `--worktree ".worktrees/issue-<issue-number>"`.
   - `spec-tracker.mjs` enforces `[VERIFICATION_GATE_BLOCKED]` unless `.verification/issue-<N>.json` has `verdict: "PASS"`, matches `HEAD` SHA, and includes existing desktop + mobile screenshots for `area:ui` tickets.

### 4. Combined Verification, Visual Contact Sheet & PR Gate

1. Run a final verification pass on `<parent-branch>` (`Workspace: "inherit"`) confirming the integrated spec builds and passes unit + Playwright E2E checks cleanly.
2. **Run Deterministic Documentation Tools (ERD, API spec, module-map):**
   - Check `docs/adr/` and the repository's scripts/configs for the project's deterministic **ERD**, **API spec**, and **module-map** generation tools.
   - **If configured:** Run each tool's deterministic command on `<parent-branch>` and commit any regenerated artifacts on `<parent-branch>` before `ready-for-pr`.
   - **If any tool is missing or not installed yet:** Ask the user whether to **install/set up** the missing tool(s) now (following the recorded ADR if present, or recommending stack-appropriate options) or **skip** for this spec. Never silently ignore missing tools.
3. Verify zero leftover worktrees and transition `#<spec>` to **`In Review`**:
   ```bash
   node "<skill-dir>/scripts/spec-tracker.mjs" ready-for-pr --spec <spec-number> --parent-branch <parent-branch>
   ```
4. **Stop for Human Approval:** Present a concise summary table of completed sub-issues **plus a Visual Contact Sheet** (linking/embedding the captured desktop & mobile screenshots alongside prototype references) and ask for approval before opening a PR to `<base-branch>`.
5. **After Approval:**
   - If UI screenshots were captured in `.verification/screenshots/`, publish them to an isolated asset branch (e.g., `pr-assets/spec-<spec-number>`) from a temp directory so `main` stays free of verification binaries, and embed the **Visual Contact Sheet** table (Prototype vs. Desktop vs. Mobile) in the PR body. If E2E video recordings are produced (e.g., `.webm`), optionally convert key journeys to lightweight animated `.webp`/`.gif` clips on the same asset branch and embed an **E2E Demo** section in the PR body.
   - Open the PR via `gh pr create --base <base-branch> --head <parent-branch>` referencing `Closes #<spec>` and `Closes #<sub-issue>` for each sub-issue (including the Visual Contact Sheet when applicable).
   - Only merge the PR (`gh pr merge <pr> --merge`), set `#<spec>` to **`Done`** (`spec-tracker.mjs set-status --issue <spec-number> --status "Done"`), and fast-forward local `<base-branch>` if the user explicitly asks to merge it.
