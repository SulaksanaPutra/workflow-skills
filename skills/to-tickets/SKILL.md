---
name: to-tickets
description: "Break 1-to-N GitHub Spec Issues in a Milestone (or a single Spec Issue) into small, single-context vertical-slice sub-issues in one run, wiring native GitHub sub-issues, native blocked_by dependencies, standardized labels, and optional Projects v2 Kanban status."
disable-model-invocation: true
---

# To Tickets

Break **one or all open GitHub Spec Issues** in a batch/Milestone into **tracer-bullet vertical-slice sub-issues** in a **single session**—complete with native GitHub Sub-Issue hierarchy, native `blocked_by` edges (both intra-spec and cross-spec), standardized Kanban/triage labels, and an immediate execution frontier.

## Position & Core Principle

`/grill-with-docs` → `/ui-contract` → `/to-spec` → **`/to-tickets`**

- **One run covers the whole Milestone:** Never force the user to open separate sessions per Spec Issue. Unless the user targets a single issue (e.g., `/to-tickets #22`), discover all open `type:spec` issues in the active Milestone/repo lacking sub-issues and process them together.
- **GitHub-only, zero `.scratch/`:** Every ticket is published directly as a GitHub sub-issue under its Parent Spec Issue. Never create `.scratch/.../issues/*.md` files.

## Process

### 1. Discover Target Spec Issues & Governing Docs
1. Identify target Spec Issue(s):
   - Explicit argument (`/to-tickets #22` or Milestone name): fetch those Spec Issue bodies via `gh issue view <num> --json number,title,body,milestone,labels`.
   - No argument: query open `type:spec` issues via `gh issue list --label "type:spec" --state open --json number,title,body,milestone,labels` and filter to those not yet decomposed.
2. Read the repository's permanent source-of-truth docs:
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
1. **Foundation First:** Shared UI primitive and App Shell slices block downstream UI feature slices across all sibling specs.
2. **Canonical Shared Modals:** Shared create/edit/confirmation modals defined in `docs/ui-contract.md` are built once in their owning slice and reused by downstream slices.
3. **Global Preferences / Settings Wiring:** Slices persisting cross-cutting preferences (currency, defaults, limits, notification rules) are either **blocked by** their consuming feature slices or paired with a dedicated cross-cutting integration slice blocked by all consumers.
4. **Interactive + Responsive Verification Gate:** Final E2E verification slices are blocked by the feature slices they exercise and must test live interactions + desktop/mobile viewports without horizontal overflow.

### 4. Unified Review Gate (One Approval for the Entire Batch)
Present **one consolidated plan** grouped by Parent Spec Issue (`Spec #22: <Title>`), showing for every proposed ticket:
- **Key** (`S1-T1`, `S1-T2`, `S2-T1`, …), **Title**, **Size** (`S` | `M`), **Priority** (`p0` | `p1` | `p2`), and **Areas** (`ui`, `api`, `db`, `infra`)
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

*(Use `--dry-run` first if verifying DAG order and rendered Markdown; pass `--project <number>` if syncing a specific GitHub Project v2 board; leave tickets unassigned by default unless the user explicitly passes `--assign`.)*

The script deterministically:
1. Rejects `size:L` slices (unless `--allow-large` was explicitly approved) and validates that `blockedBy` is a valid DAG with zero cycles.
2. Ensures all standardized GitHub labels exist (`type:*`, `area:*`, `priority:*`, `size:*`, `status:*`, `ready-for-agent`, `needs-human`, `feature:<slug>`).
3. Publishes tickets in **topological order** across all specs, resolving symbolic keys (`S1-T1`) into real `#<issue>` numbers inside every ticket body and inheriting each Parent Spec's Milestone.
4. Sets Kanban labels (`status:ready` for the unblocked frontier, `status:backlog` for blocked tickets) + `ready-for-agent`.
5. Attaches **native GitHub Sub-Issue** links (`POST .../issues/{spec}/sub_issues`) and **native `blocked_by` Issue Dependencies** (`POST .../issues/{ticket}/dependencies/blocked_by`).
6. Syncs to GitHub Projects v2 (`Ready` vs `Backlog`) when configured and authorized, without failing if `project` scope is absent.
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
- [ ] Typecheck, lint, and build pass with zero regressions
```

### Content Guardrails
- **Every ticket carries `References`:** Include repo-relative prototype, `docs/ui-contract.md`, `docs/domain-model.md`, `docs/glossary.md`, ADR, and Parent Spec `#N` references on **every** ticket (foundation, modals, backend/API, cross-cutting settings, and E2E—not just 1-to-1 page tickets) so fresh workers never drift from product expectations.
- **No implementation file paths (`src/...`):** Codebase paths shift as upstream slices land; reference domain modules/concepts and governing `docs/` / prototype files instead.

## Manifest Schema for `scripts/publish-tickets.mjs`

```json
{
  "tickets": [
    {
      "key": "S1-T1",
      "parentIssue": 22,
      "title": "Bootstrap core ledger schema and seed fixtures",
      "type": "feature",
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
1. Published sub-issues grouped under each Parent Spec Issue.
2. The **Immediate Execution Frontier** (all `status:ready` tickets with zero open blockers that `opencode-orchestrator` or subagents can execute immediately—in parallel `--worktree` waves when touching disjoint file sets).
