---
name: to-spec
description: "Synthesize the current design and permanent repo docs into 1-to-N capability-scoped GitHub Spec Issues under a Milestone, using native GitHub Issue Types and automatic GitHub Projects v2 board creation/sync. Pipeline step 3 after /grill-with-docs and /ui-contract, before /to-tickets."
disable-model-invocation: true
---

# To Spec

Synthesize the current conversation and permanent repository documentation into **1-to-N capability-scoped GitHub Spec Issues**—using **native GitHub Issue Types** (no custom `type:*` labels) and automatically attaching to an existing **GitHub Project v2** board (or creating and linking one if none exists).

## Position & Core Principle

`/grill-with-docs` → `/ui-contract` → **`/to-spec`** → `/to-tickets`

A Spec Issue is a **frozen, per-batch decision record** published directly on GitHub Issues:
- **Not a mega-document:** Never cram an entire multi-capability application into a single giant spec that produces epic-sized tickets.
- **Not a screen silo:** Capabilities often cut across multiple screens and modals (e.g., settlements touch dashboard cards, group views, and a modal). Slice specs by **cohesive user-facing capability** sized to yield roughly **3–8 vertical-slice tickets** each.
- **Never duplicated in git:** The GitHub Spec Issue *is* the spec. Do not write `.scratch/.../spec.md` or `docs/spec.md`. Permanent product rules live in `docs/glossary.md`, `docs/domain-model.md`, `docs/adr/*`, and `docs/ui-contract.md`; each Spec Issue links to those repo-relative files.

## Process

### 1. Gather Repository, Auth & GitHub Context
1. Verify GitHub repository access and `project` token scope upfront:
   - Run `gh repo view --json nameWithOwner,hasIssuesEnabled` and `gh auth status`.
   - If `gh auth status` lacks `project` (or `read:project`) scope needed to inspect/create GitHub Projects v2 boards, ask the user to run `gh auth refresh -h github.com -s project` before publishing (unless they explicitly ask to skip Project board sync via `--skip-project`).
2. Read existing permanent docs if not already in context: `docs/glossary.md`, `docs/domain-model.md`, `docs/adr/*`, `docs/ui-contract.md`, and referenced visual prototypes.
3. Explore existing codebase modules and test suites (if any) to identify current architecture and testing conventions.

### 2. Right-Size Into 1-to-N Capability Specs (Spec Map)
Evaluate the scope being planned:
- **Single capability / focused delta** (naturally 3–8 vertical-slice tickets): Plan **1 Spec Issue**.
- **Multi-capability batch / greenfield MVP** (would exceed ~8 tickets): Decompose into an ordered **Spec Map** of **N Capability Specs** under a shared **GitHub Milestone**:
  1. **Foundation Spec** (when bootstrapping): Shared UI primitive inventory, responsive App Shell frame, core schema/migrations, auth/seed baseline, and (for web UI repos) the **Playwright E2E + desktop/mobile screenshot harness** with test auth/seed helpers so every subsequent UI spec can verify live rendering from day 1.
  2. **Core Capability Specs** (1 per cohesive workflow/domain capability): Ordered by genuine dependency edges.
  3. **Cross-Cutting Preferences / Exports / Verification Spec** (when applicable): Global settings wiring across consumers, data exports, and full cross-spec regression E2E if not absorbed cleanly into capability specs.
- **Complete `ui-contract` Coverage:** When `docs/ui-contract.md` exists, assign every `Wired` shell element, canonical shared modal, and in-scope screen section to a specific spec in the Spec Map so nothing is orphaned or built twice.

### 3. Propose Spec Map & Testing Seams (Single Approval Gate)
Do not re-interview product requirements, **but** present one concise summary for user confirmation before publishing to GitHub:
1. **Target Milestone & Project Board** (Milestone title + existing repo GitHub Project v2 board or new board title to create).
2. **Spec Map Table**: Key (`S1`, `S2`, …), `Spec: <Title>`, Capability scope + owned `ui-contract` shell/modals, Spec-level dependencies, and estimated ticket count (`3–8`).
3. **High-Level Testing Seams**: Prefer existing high-level seams that verify external behavior rather than internal implementation details; aim for the fewest, highest-leverage seams across the codebase.

Wait for the user to confirm (or adjust) the Spec Map and testing seams before creating GitHub issues.

### 4. Publish Formatted GitHub Spec Issues
Once confirmed, write a temporary JSON manifest (outside tracked repo files, e.g., OS temp directory) and run the bundled publisher script:

```bash
node "<skill-dir>/scripts/publish-specs.mjs" --manifest "<temp-manifest.json>"
```

*(Pass `--dry-run` first if validating structure, `--project <number>` to target a specific Project v2 number, `--skip-project` only if the user explicitly declines Projects v2, or `--assign @me` only when requested.)*

The script automatically:
- Resolves **native GitHub Issue Types** on the repository (selecting `Spec` or `Epic` when configured on the org/user, otherwise `Feature`)—never creating custom `type:*` labels.
- Ensures non-type metadata labels exist (`area:ui|api|db|infra`, `priority:p0|p1|p2`, `size:S|M|L`, `ready-for-agent`, `needs-human`, `feature:<slug>`).
- **Discovers or creates the GitHub Project v2 board:** Reuses an open Project v2 already linked to the repository (or an existing open owner-level project matching the project/milestone/repo name and links it to the repository); if none exists, creates a new Project v2 linked to the repository and initializes Kanban `Status` columns (`Backlog`, `Ready`, `In Progress`, `In Review`, `Done`).
- Creates or reuses the GitHub Milestone, publishes all 1..N Spec Issues in dependency order, runs a second reconciliation pass so both upstream (`{{S1}}`) and forward/sibling (`{{S2}}`, `{{S3}}`) placeholders resolve to real `#<issue>` numbers, rejects `file://` or OS-absolute paths, attaches native `blocked_by` dependencies, adds every Spec Issue to the Project v2 board (`Ready` if unblocked, `Backlog` if blocked), and leaves issues unassigned by default.

## Spec Issue Body Template

Every Spec Issue body must follow this structure:

```markdown
## Summary
One-paragraph overview of the capability, target Milestone, and upstream Spec dependencies (e.g., `Depends on {{S1}}` or `None`).

## Problem Statement
The user/product problem this capability solves, from the user's perspective.

## Solution
How this capability works end-to-end from the user's perspective, using ubiquitous language from `docs/glossary.md`.

## User Stories
1. As a <actor>, I want <capability>, so that <benefit>.
2. ...

## Scope & UI Ownership
### In Scope
- Concrete workflows, endpoints, calculations, and UI surfaces covered by this spec.

### Shell & Shared Modal Ownership *(include when `docs/ui-contract.md` applies)*
- Exact App Shell controls, shared URL/context state, and canonical modals wired by this spec.

### Out of Scope
- Capabilities deferred or handled by sibling Spec Issues (reference sibling `{{S2}}` keys where helpful).

## Implementation Decisions
- Modules, public interfaces, data model / schema rules, API contracts, state transitions, and invariants.
- **No `file:///` URIs or implementation file paths (`src/...`)** that go stale quickly.
- *Exception:* Concise state-machine, schema, or type-shape snippets from a prototype that express a decision more precisely than prose.

## Testing Seams
- High-level behavioral seams, what makes a good external-behavior test for this capability, and prior art in the repo.

## Governing References
- `docs/ui-contract.md` (list exact section headings covered)
- Repo-relative visual prototypes (e.g., `.stitch/<screen>.png`, `.stitch/<screen>.html`, `.stitch/DESIGN.md`)
- `docs/domain-model.md`, `docs/glossary.md`, and specific `docs/adr/NNNN-<slug>.md` files

## Sub-Issues
_Populated automatically via native GitHub Sub-Issues when `/to-tickets` runs._
```

## Manifest Schema for `scripts/publish-specs.mjs`

```json
{
  "projectTitle": "Product Roadmap",
  "milestone": {
    "title": "v1.0 — Core Release",
    "description": "End-to-end core capabilities"
  },
  "specs": [
    {
      "key": "S1",
      "title": "Spec: Foundation — App Shell, Shared Primitives & Base Schema",
      "issueType": "Feature",
      "feature": "foundation",
      "priority": "p0",
      "areas": ["ui", "db"],
      "blockedBySpecs": [],
      "body": "## Summary\n..."
    }
  ]
}
```

## Handoff
Report the published Milestone, GitHub Project v2 board URL, and Spec Issue URLs/numbers, delete the temporary manifest file, and tell the user they can run **`/to-tickets`** once to break all published Spec Issues into vertical-slice sub-issues on the same board.
