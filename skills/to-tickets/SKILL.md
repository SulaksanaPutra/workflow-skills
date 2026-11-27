---
name: to-tickets
description: "Break 1-to-N GitHub Spec Issues in a Milestone (or a single Spec Issue) into small, single-context vertical-slice sub-issues in one run, using native GitHub Issue Types, native sub-issues, native blocked_by dependencies, and automatic GitHub Projects v2 Kanban creation/sync."
disable-model-invocation: true
---

# To Tickets

Break **one or all open GitHub Spec Issues** in a batch/Milestone into **tracer-bullet vertical-slice sub-issues** in a **single session**—complete with **native GitHub Issue Types** (`Task` / `Bug`), native GitHub Sub-Issue hierarchy, native `blocked_by` edges (intra-spec and cross-spec), and automatic **GitHub Projects v2** Kanban board attachment/creation.

## Position & Core Principle

`/grill-with-docs` → `/ui-contract` → `/to-spec` → **`/to-tickets`** → `/execute-spec`

- **One run covers the whole Milestone:** Never force the user to open separate sessions per Spec Issue. Unless the user targets a single issue (e.g., `/to-tickets #22`), discover all open root Spec Issues in the active Milestone/repo lacking sub-issues and process them together.
- **Native GitHub primitives over label clutter:** Use native GitHub Issue Types (`Task`, `Bug`, `Feature`) instead of custom `type:*` labels, and native GitHub Projects v2 `Status` (`Backlog`, `Ready`, `In Progress`, `In Review`, `Done`) instead of stale `status:*` labels.
- **GitHub-only, zero `.scratch/`:** Every ticket is published directly as a GitHub sub-issue under its Parent Spec Issue. Never create `.scratch/.../issues/*.md` files.

## Process

### 1. Discover Target Spec Issues, Auth Scope & Governing Docs
1. Check `gh auth status` upfront: if the token lacks `project` (`read:project` / `project`) scope required to list, create, and update GitHub Projects v2 boards, prompt the user to run `gh auth refresh -h github.com -s project` before publishing (unless `--skip-project` was explicitly requested).
2. Identify target Spec Issue(s):
   - Explicit argument (`/to-tickets #22` or Milestone name): fetch those Spec Issue bodies via `gh issue view <num> --json number,title,body,milestone,labels`.
   - No argument: run the bundled discovery command to list all open root Spec Issues that do not yet have sub-issues:
     ```bash
     node "<skill-dir>/scripts/publish-tickets.mjs" --discover-specs
     ```
3. Read the repository's permanent source-of-truth docs:
   - `docs/ui-contract.md` (when present) and referenced visual prototype paths (`.stitch/*`, `mockups/*`, `DESIGN.md`)
   - `docs/domain-model.md`, `docs/glossary.md`, and `docs/adr/*`

### 2. Draft Vertical Slices (Parallel Per-Spec Isolation When `N >= 2`)
- **Single Spec Issue (`N = 1`):** Explore relevant codebase touchpoints and draft 3–8 vertical slices directly.
- **Multiple Spec Issues (`N >= 2`):** Prevent context bloat by fanning out **parallel read-only workers** (up to 4 concurrent subagents or `opencode-orchestrate --tier fast` runners, one per Spec Issue). Each worker reads its assigned Spec Issue + permanent repo docs + relevant codebase seams and returns candidate `size:S`/`size:M` vertical slices with proposed intra-spec and upstream dependencies.

#### Vertical-Slice & Sizing Guardrails
- **Narrow end-to-end tracer bullets:** Each slice cuts completely through schema, API/domain logic, UI, and behavioral tests—never horizontal layer-only tickets ("build all tables", "build all endpoints").
- **Single-context size cap (`size:S` or `size:M`):** Target **3–8 tickets per Spec Issue**. If a candidate ticket would be `size:L` (e.g., bundling 10 database tables + 12 UI primitives + full app shell, or mixing two independent workflows), **split it before presenting** (for instance, separate *Core Schema & Seed* from *Shared UI Primitives* and *Responsive App Shell*).
- **Wide mechanical refactors (the sole exception):** When renaming/retyping a shared symbol fans across the whole codebase, sequence as **expand → batched migrations → contract** so CI stays green at every step.

### 3. Wire Intra-Spec & Cross-Spec Blocking Edges
Merge the per-spec drafts in the orchestrator and verify cross-cutting edges that isolated slicing often misses:
1. **Foundation First:** Shared UI primitive, App Shell, and (for web UI repos) **Playwright E2E + screenshot harness** slices block downstream UI feature slices across all sibling specs so live browser verification runs from Wave 1 onward.
2. **Canonical Shared Modals:** Shared create/edit/confirmation modals defined in `docs/ui-contract.md` are built once in their owning slice and reused by downstream slices.
3. **Global Preferences / Settings Wiring:** Slices persisting cross-cutting preferences (currency, defaults, limits, notification rules) are either **blocked by** their consuming feature slices or paired with a dedicated cross-cutting integration slice blocked by all consumers.
4. **Interactive + Responsive Verification Gate:** Every `area:ui` slice verifies live interactions, zero horizontal overflow (`scrollWidth <= innerWidth`), and prototype layout parity at desktop (`1280x800`) and mobile (`375x812`) viewports (with screenshots). Cross-spec E2E slices cover full end-to-end journeys across specs.

### 4. Unified Review Gate (One Approval for the Entire Batch)
Present **one consolidated plan** grouped by Parent Spec Issue (`Spec #22: <Title>`), showing for every proposed ticket:
- **Key** (`S1-T1`, `S1-T2`, `S2-T1`, …), **Title**, **Issue Type** (`Task` | `Bug`), **Size** (`S` | `M`), **Priority** (`p0` | `p1` | `p2`), and **Areas** (`ui`, `api`, `db`, `infra`)
- **Blocked by:** exact symbolic keys (`S1-T1`, `S1-T2`) or `None (immediate frontier)`
- **What it delivers:** user-observable end-to-end behavior

Ask the user once:
- Does the slice granularity feel right (`S`/`M`, single context window each)?
- Are both intra-spec and cross-spec `Blocked by` edges accurate and minimal?

Iterate until approved.

### 5. Publish Topologically via `scripts/publish-tickets.mjs`
Once approved, write the structured ticket manifest to a temporary file (e.g., OS temp directory, never inside tracked repo directories) and execute:

```bash
node "<skill-dir>/scripts/publish-tickets.mjs" --manifest "<temp-manifest.json>"
```

*(Use `--dry-run` first if verifying DAG order and rendered Markdown; pass `--project <number>` to target a specific Project v2 board; leave tickets unassigned by default unless the user explicitly passes `--assign`.)*

The script deterministically:
1. Rejects `size:L` slices (unless `--allow-large` was explicitly approved), rejects `file://` URIs and OS-absolute paths, and validates that `blockedBy` is a valid DAG with zero cycles.
2. Discovers an existing open **GitHub Project v2** board linked to the repository (or matching owner-level project and links it), or **creates and links a new Project v2 board** with Kanban `Status` options (`Backlog`, `Ready`, `In Progress`, `In Review`, `Done`) when none exists.
3. Ensures clean metadata labels (`area:*`, `priority:*`, `size:*`, `ready-for-agent`, `needs-human`, `feature:<slug>`)—never creating custom `type:*` or `status:*` labels.
4. Publishes tickets in **topological order** across all specs, sets each ticket's **native GitHub Issue Type** (`Task` by default, or `Bug` / `Feature`), resolves both upstream and forward `{{S*-T*}}` placeholders into real `#<issue>` numbers, and inherits each Parent Spec's Milestone.
5. Attaches **native GitHub Sub-Issue** links (`POST .../issues/{spec}/sub_issues`) and **native `blocked_by` Issue Dependencies** (`POST .../issues/{ticket}/dependencies/blocked_by`).
6. Adds every ticket to the **GitHub Project v2** board with `Status = Ready` for the unblocked frontier and `Status = Backlog` for blocked tickets.
7. Do **not** close or rewrite the Parent Spec Issue prose.

## Ticket Issue Body Format (Rendered by `publish-tickets.mjs`)

```markdown
## Parent
#<spec-issue-number>

## What to build
End-to-end user-observable behavior this slice delivers (using `docs/glossary.md` terms—no layer-by-layer checklist or stale `src/...` paths).

## Acceptance criteria
- [ ] Testable behavioral criterion 1
- [ ] Testable behavioral criterion 2

## References
- `docs/ui-contract.md#<exact-section>` *(whenever UI applies)*
- Repo-relative visual prototypes (e.g., `.stitch/<screen>.png`, `.stitch/<screen>.html`, `.stitch/DESIGN.md`)
- Parent Spec `#<spec-issue-number>`, `docs/domain-model.md`, `docs/glossary.md`, and governing `docs/adr/NNNN-<slug>.md`

## Blocked by
- `#<blocker-number>` — <Blocker title> *(or `None (can start immediately)`)*

## Definition of done
- [ ] Automated behavioral tests cover acceptance criteria at the agreed testing seam
- [ ] *(For `area:ui` tickets)* Live Playwright check passes desktop (`1280x800`) and mobile (`375x812`) rendering, zero horizontal overflow, and prototype layout parity with screenshots
- [ ] Typecheck, lint, and build pass with zero regressions
```

### Content Guardrails
- **Every ticket carries `References`:** Include repo-relative prototype, `docs/ui-contract.md`, `docs/domain-model.md`, `docs/glossary.md`, ADR, and Parent Spec `#N` references on **every** ticket (foundation, modals, backend/API, cross-cutting settings, and E2E—not just 1-to-1 page tickets) so fresh workers never drift from product expectations.
- **No `file:///` URIs or implementation file paths (`src/...`):** Never copy IDE chat `file:///...` links or OS-specific absolute paths (`C:\...`, `d:/...`) into issue bodies (`publish-tickets.mjs` rejects them). Avoid `src/...` paths that shift as upstream slices land; reference domain modules/concepts and governing repo-relative `docs/` / prototype files instead.

## Manifest Schema for `scripts/publish-tickets.mjs`

```json
{
  "projectTitle": "Product Roadmap",
  "tickets": [
    {
      "key": "S1-T1",
      "parentIssue": 22,
      "title": "Bootstrap core ledger schema and seed fixtures",
      "issueType": "Task",
      "feature": "foundation",
      "priority": "p0",
      "size": "S",
      "areas": ["db"],
      "blockedBy": [],
      "whatToBuild": "...",
      "acceptanceCriteria": ["..."],
      "references": [
        "Parent Spec `#22`",
        "`docs/domain-model.md`",
        "`docs/adr/0001-architecture.md`"
      ],
      "definitionOfDone": [
        "Automated tests verify schema constraints and seed fixtures",
        "Typecheck and build pass"
      ]
    }
  ]
}
```

## Handoff & Frontier Execution
Delete the temporary manifest file and report:
1. GitHub Project v2 board URL and published sub-issues grouped under each Parent Spec Issue.
2. The **Immediate Execution Frontier** (all `Ready` tickets with zero open blockers, ready to run via `/execute-spec #<spec>`).
