---
name: grill-with-docs
description: "Conduct a structured architecture and domain-modeling interview that locks down edge cases, state transitions, and invariants while maintaining permanent repository docs (docs/glossary.md, docs/domain-model.md, and docs/adr/). Pipeline step 1 before /ui-contract, /to-spec, and /to-tickets."
disable-model-invocation: true
---

# Grill with Docs

Sharpen a product design, feature batch, or visual prototype through a focused architectural interview while capturing enduring decisions into permanent repository documentation.

## Position in the Workflow Pipeline

`/grill-with-docs` → `/ui-contract` *(when UI/mockups exist)* → `/to-spec` → `/to-tickets`

This skill produces **permanent, whole-product repository docs** (`docs/glossary.md`, `docs/domain-model.md`, `docs/adr/NNNN-<slug>.md`). Because these documents outlive any single release or ticket batch, never embed temporary paths, Spec Issue numbers, or Ticket IDs inside them.

## Process

### 1. Inspect Existing Baseline & Visual Inputs
Before asking the user anything:
- Read existing `docs/glossary.md`, `docs/domain-model.md`, `docs/adr/`, and `docs/ui-contract.md` if present so you build incrementally on prior decisions instead of re-asking settled questions.
- Inspect the codebase structure and every design or prototype artifact provided (e.g., `.stitch/`, `design/`, `mockups/`, Figma exports, HTML prototypes, screenshots, `DESIGN.md`).
- Check whether deterministic **ERD**, **API spec**, and **module-map** tools are already implemented/configured in the repository (e.g., package/build scripts, tool configs, or an existing ADR) so you only raise missing ones during the interview.

### 2. Apply the Visual Prototype Guardrail
Whenever visual prototypes, screenshots, HTML mockups, or `DESIGN.md` exist:
- **Governing UX by default:** Treat the provided screens and controls as the intended product UI/UX expectation. Do not invent unsolicited screens or redesign layouts unless the user asks.
- **Flag contradictions early:** If two visual sources conflict (for example, `DESIGN.md` describes a dark marketing theme while screen mockups use a light application layout, or two screens imply incompatible scoping rules), surface the exact conflict and ask which source governs tokens vs. layout/behavior.
- **Grill behind the glass:** Focus questions on backend data flows, state transitions, permissions, calculations/rounding, concurrency/locking, real vs. simulated integrations, and failure modes required to make every visible control actually work.

### 3. Conduct the Interview in Focused Rounds
Walk down the decision tree systematically rather than dumping every question at once:
- Ask **3–5 high-leverage questions per round**, grouped by dependency so early answers prune downstream branches.
- Challenge ambiguous assumptions and surface concrete edge cases (empty/boundary states, deletion vs. archiving, idempotency, permission boundaries, cross-screen state semantics).
- Offer a brief recommended option on technical tradeoffs when one choice clearly fits the existing stack or prototype better, while leaving product intent to the user.
- **Deterministic Documentation Tooling (only if not yet implemented):** If any of **ERD**, **API spec**, or **module-map** generation lacks a deterministic tool in the repository, ask the user to choose the deterministic tool for each missing category (recommending options that fit the project's stack—such as schema-driven ERD generators, code/schema-first OpenAPI or typed contract generators, and static dependency/module graph tools). Clarify that **initializing the chosen tools is part of the first spec** (not performed during `/grill-with-docs`) and that **running them happens deterministically after each `/execute-spec` completes**. Skip any category that is already implemented.
- Continue rounds until core entities, state transitions, invariants, and scope boundaries have zero unresolved ambiguity.

### 4. Write & Incrementally Update Living Repository Docs
As decisions lock in (either progressively across rounds or immediately once core branches settle), create or update the permanent documentation in `docs/`:

1. **`docs/glossary.md` — Ubiquitous Language**
   - Concise definitions of domain terms used across code, specs, and tickets.
   - Keep definitions current; replace `TBD` placeholders once resolved.

2. **`docs/domain-model.md` — Entities, Lifecycles & Invariants**
   - Core domain entities, key attributes/relationships, and state lifecycles.
   - Explicit domain invariants (conservation laws, immutability boundaries, scoping rules, access rules) stated precisely enough that any worker can test against them.
   - On subsequent feature batches, update incrementally (add/revise affected entities and invariants without erasing unrelated domain areas).

3. **`docs/adr/NNNN-<slug>.md` — Architectural Decision Records**
   - Number sequentially (`0001-...`, `0002-...`).
   - Include `Status` (`Accepted` or `Superseded by ADR-NNNN`), `Date`, `Context`, `Decision`, and `Consequences`.
   - When deterministic **ERD**, **API spec**, or **module-map** tools are chosen during the interview, record the selected tools, commands, and output locations in an ADR—noting that tool setup/initiation is part of the first spec and deterministic execution runs after each `/execute-spec`.
   - When a later batch changes an earlier architectural choice, write a new ADR and update the prior ADR's status to `Superseded by ADR-NNNN` rather than leaving contradictory open questions in old files.

### Artifact Hygiene Rules
- **Repo-relative paths only (no `file:///` URIs):** IDE chat instructions often require `[name](file:///...)` links in *chat replies*, which break on GitHub and other developers' machines. Inside repository `docs/*.md` files, never write `file://` URIs or OS-specific absolute paths (`C:\...`, `d:/...`, `/Users/...`)—use repo-relative paths such as `` `.stitch/dashboard.png` `` or `docs/adr/0001-auth.md`.
- **Zero batch/tracker leakage:** Never reference per-batch Spec Issues, Ticket numbers, or scratch directories inside `docs/`.

### 5. Handoff
Once the interview concludes and `docs/glossary.md`, `docs/domain-model.md`, and `docs/adr/*` are written:
- If the scope includes UI screens, prototypes, or visual design docs, direct the user to run **`/ui-contract`** next to lock shared UI primitives, app-shell state, and screen parity before generating specs.
- If the scope is strictly backend, CLI, or infrastructure with no UI surface, direct the user straight to **`/to-spec`**.
