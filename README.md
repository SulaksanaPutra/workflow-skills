# Workflow Skills

A five-stage, visual-first planning, ticketing, and execution pipeline for AI coding agents:

```text
/grill-with-docs  ->  /ui-contract  ->  /to-spec  ->  /to-tickets  ->  /execute-spec
```

## Skills Included

- **`skills/grill-with-docs`** — Adversarial design & domain-modeling interview. Treats provided visual prototypes (Stitch, Figma, HTML mockups, screenshots, `DESIGN.md`) as the governing UI/UX expectation by default, grills backend data flows, state transitions, invariants, and scope boundaries, and—when not yet implemented—guides selection of deterministic **ERD**, **API spec**, and **module-map** tools (recorded in `docs/adr/` for first-spec setup).
- **`skills/ui-contract`** — Bridges domain specs and visual prototypes into `docs/ui-contract.md` (source precedence, shared UI primitive inventory, app shell ownership & responsive rules, screen/modal parity checklists, and cross-cutting ticket dependencies).
- **`skills/to-spec`** — Synthesizes the conversation, glossary, ADRs, and visual prototypes into a structured specification while keeping implementation paths out and anchoring to source-of-truth design/architecture artifacts.
- **`skills/to-tickets`** — Breaks specs and UI contracts into tracer-bullet vertical-slice tickets with explicit blocking edges and consistent `References` pointing to governing prototypes, contracts, specs, glossaries, and ADRs.
- **`skills/execute-spec`** — Executes a GitHub Spec Issue and its sub-issues across sequential/parallel dependency waves with blind verification receipts, runs configured deterministic **ERD**, **API spec**, and **module-map** tools after each spec (prompting to install or skip if missing), and stops for human approval with a visual contact sheet before opening a PR.

Each skill includes `evals/evals.json` test cases for regression checking.
