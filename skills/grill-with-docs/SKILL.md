---
name: grill-with-docs
description: A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go.
disable-model-invocation: true
---

Call the Skill tool twice, for "grilling" and "domain-modeling".

## Visual Prototype Guardrail
When the user provides visual prototypes or design artifacts (e.g., Stitch, Figma, HTML mockups, screenshots, `DESIGN.md`):
- Treat the provided screens and interactions as the **governing UI/UX product expectation** by default.
- Focus the interview on the **backend data flows, state transitions, domain model, invariants, edge cases, and practical scope boundaries** needed to power those screens.
- Do **not** invent new UX or critique/redesign the provided UI unless the user explicitly asks for UX changes, or two visual sources directly contradict each other (in which case, flag the contradiction and ask which governs).
