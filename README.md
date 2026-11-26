# Workflow Skills

A four-stage, visual-first planning and ticketing pipeline for AI coding agents:

```text
/grill-with-docs  ->  /to-spec  ->  /ui-contract  ->  /to-tickets
```

## Skills Included

- **`skills/grill-with-docs`** — Adversarial design & domain-modeling interview. Treats provided visual prototypes (Stitch, Figma, HTML mockups, screenshots, `DESIGN.md`) as the governing UI/UX expectation by default and grills backend data flows, state transitions, invariants, and scope boundaries.
- **`skills/to-spec`** — Synthesizes the conversation, glossary, ADRs, and visual prototypes into a structured specification while keeping implementation paths out and anchoring to source-of-truth design/architecture artifacts.
- **`skills/ui-contract`** — Bridges domain specs and visual prototypes into `docs/ui-contract.md` (source precedence, shared UI primitive inventory, app shell ownership & responsive rules, screen/modal parity checklists, and cross-cutting ticket dependencies).
- **`skills/to-tickets`** — Breaks specs and UI contracts into tracer-bullet vertical-slice tickets with explicit blocking edges and consistent `References` pointing to governing prototypes, contracts, specs, glossaries, and ADRs.

Each skill includes `evals/evals.json` test cases for regression checking.
