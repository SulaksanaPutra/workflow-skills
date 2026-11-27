---
name: ui-contract
description: "Create or incrementally update docs/ui-contract.md as a permanent, whole-product UI baseline bridging visual prototypes (Stitch, Figma, HTML mockups, screenshots, DESIGN.md) and domain docs before /to-spec and /to-tickets. Use whenever a project has visual designs or mockups and needs shared UI primitive inventories, app-shell state contracts, responsive rules, and screen/modal parity checklists—or when auditing design-to-code drift."
---

# UI Contract

Establish and maintain `docs/ui-contract.md` as the **permanent, living UI baseline** for the repository whenever visual prototypes, mockups, or design docs exist.

## Why This Step Precedes `/to-spec` and `/to-tickets`

`/grill-with-docs` → **`/ui-contract`** → `/to-spec` → `/to-tickets`

Domain interviews and feature specs naturally focus on entities, APIs, and user stories. Without a dedicated UI contract in git:
- Foundation work under-builds shared UI primitives, causing feature tickets to hand-roll inconsistent raw HTML controls.
- Global shell elements (sidebars, search inputs, period/workspace pickers, notification menus) get rendered as dead mockup chrome or duplicated inside individual pages.
- Global preferences/settings get saved to a database without ever being wired into consuming screens.

Running `/ui-contract` **before `/to-spec`** keeps `docs/ui-contract.md` a pure, permanent product document. Specs and tickets then point **upward** to `docs/ui-contract.md#<section>`, while `docs/ui-contract.md` never points downward to temporary files, Spec Issue numbers, or per-batch Ticket IDs.

## Process

### 1. Audit Visual Sources & Resolve Contradictions
Inspect all visual artifacts in the repository (e.g., `.stitch/`, `design/`, `mockups/`, `DESIGN.md`, HTML/CSS prototypes, screenshots) alongside `docs/glossary.md`, `docs/domain-model.md`, and `docs/adr/`.
- **Spatial Placement vs. Semantic Precedence:** Visual prototypes/mockups govern **spatial placement** (e.g., whether an indicator lives in a global Top Bar vs. a page-level header, or which controls appear on which route). Domain docs and ADRs govern **data semantics, calculations, and state transitions**. `DESIGN.md` governs foundational tokens (colors, typography, radii).
- Verify whether `DESIGN.md` and screen prototypes agree. If colors, typography, theme polarity, or navigation chrome conflict, state explicitly which source governs design tokens vs. screen layout.
- Cross-check every proposed App Shell item against **every** screen mockup: never promote a widget that only appears in specific page headers (e.g., a sync indicator on 2 of 4 pages) into the global Top Bar unless the mockups place it there across all routes.
- Separate **real product controls** from **prototype chrome** (hardcoded demo badges, decorative links, simulated rails) so downstream specs and workers know exactly what is wired, simulated, or omitted.

### 2. Define the Shared UI Primitive Inventory
Catalog the reusable accessible UI primitives required across screens so foundation work delivers them once:
- Cover interactive controls present in the designs: `Button`, `Input` / `SearchInput`, `Select` / `Dropdown`, `Dialog` / `Modal`, `Switch` / `Toggle`, `Tabs`, `Card`, `Badge`, `Avatar`, `Table` / `Pagination`, `Progress`, `Toast` / `Alert`, etc.
- Specify the component mechanism (e.g., accessible headless primitives or native `<dialog>` wrapper), required variants/states, and forbid ad-hoc duplicate raw HTML controls in feature views.

### 3. Define the App Shell, Shared State & Modal Contract
Document how persistent chrome and cross-screen state behave across the whole product (without tying elements to one-off ticket numbers):
- For every interactive element in the App Shell (navigation links, scope/workspace switchers, period selectors, global search, notification triggers, primary action CTAs, profile menus), set status to either:
  - **`Wired`**: Define the single source of truth driving it (URL search param, shared client/server context, or API endpoint) and its expected interaction across routes.
  - **`Omit`**: Explicitly exclude prototype-only chrome so workers never ship dead buttons or unwired inputs.
- **Canonical Shared Modals**: Identify modals triggered from multiple routes (create/edit forms, confirmation flows) so one shared component serves every entry point.
- **Responsive Breakpoint Contract**: Specify desktop vs. tablet/mobile layout behavior (e.g., fixed sidebar collapsing into an off-canvas drawer below `1024px`, multi-column grids stacking cleanly with zero horizontal overflow).

### 4. Map Screen & Modal Parity Checklists
For each route and shared modal (plus required auth/utility routes implied by ADRs even if unmocked):
- Anchor to exact **repo-relative** prototype paths (both screenshot `.png` and `.html` where present).
- Document **Layout & Grid**, **Required Widgets & Interactions** (filters, empty/error states, row actions, validation gates), and **Intentional Omissions / Replacements**.

### 5. Capture Enduring Cross-Cutting UI Invariants
State the architectural UI rules that every future spec and ticket batch must respect:
- Shared UI primitives and App Shell layout land before feature views consume them.
- Persisted user/workspace preferences must wire into every consuming screen and modal end-to-end.
- Verification exercises live interactive controls (not visibility checks alone) across both desktop and mobile viewports with zero horizontal overflow.

## Output Format & Lifetime Rules

Write or incrementally update `docs/ui-contract.md` using this structure:

```markdown
# UI & Integration Contract

## 1. Visual Source Precedence & Resolved Contradictions
- Governing sources (repo-relative paths) and token vs. layout precedence rules.

## 2. Shared UI Primitive Inventory
| Primitive | Mechanism / Base | Required Variants & Accessibility | Anti-Duplication Rule |
| --- | --- | --- | --- |

## 3. App Shell, Shared State & Responsive Contract
| Shell / Shared Element | Status (`Wired` / `Omit`) | State Source (URL / Context / API) | Cross-Route Behavior |
| --- | --- | --- | --- |

### Canonical Shared Modals
- `<ModalName>`: Trigger points, shared props/modes, validation behavior.

### Responsive Rules
- Desktop vs. mobile/tablet viewport rules and overflow constraints.

## 4. Screen & Modal Parity Checklists
### <Screen or Modal Name> (ref: `<repo-relative prototype paths>`)
- **Layout**: ...
- **Required Widgets & Interactions**: ...
- **Intentional Prototype Omissions / Replacements**: ...

## 5. Enduring UI & Integration Invariants
- Cross-cutting rules for primitive reuse, preference-to-consumer wiring, and interactive desktop + mobile verification.
```

### Strict One-Way Reference Guardrails
- **Repo-relative paths only (never `file:///` URIs):** IDE chat prompts often instruct agents to format *chat* file links with `file:///...` schemes and local drive letters (`d:/...`, `C:\...`, `/Users/...`). Never copy `file://` links or absolute paths into `docs/ui-contract.md`—they break on GitHub and on every other developer's machine. Always write plain repo-relative code spans (e.g., `` `.stitch/dashboard.png` ``, `` `docs/adr/0001-tokens.md` ``) or repo-relative links.
- **Zero ephemeral or per-batch references:** Never write `.scratch/` paths, `Governing Spec` headers, GitHub Spec Issue numbers (`#22`), Ticket numbers, or an `Owner Ticket` column inside `docs/ui-contract.md`. Batch ownership belongs in `/to-spec` and `/to-tickets`.
- **Post-write sanity check:** After writing or editing `docs/ui-contract.md`, verify it contains zero `file://` schemes, zero drive-letter/home paths, and zero `.scratch` or issue-number links.
- **Incremental delta updates:** When new screens or features arrive in later milestones, update `docs/ui-contract.md` incrementally (add/revise only affected primitives, shell items, and screen checklists) while preserving existing shipped sections.

## Handoff
- After creating or updating `docs/ui-contract.md`, direct the user to run **`/to-spec`** next so capability Spec Issues map directly onto sections of `docs/ui-contract.md`.
- During code implementation and diff review, forward this skill (`--skill ui-contract`) alongside UI engineering skills so workers verify primitive reuse, shell wiring, and screen parity.
