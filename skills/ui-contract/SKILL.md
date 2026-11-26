---
name: ui-contract
description: Bridge product specs and visual prototypes (Stitch, Figma, HTML mockups, DESIGN.md) into concrete UI primitive inventories, shell-state ownership, screen parity checklists, and cross-cutting ticket dependencies before breaking work into tickets. Use this skill whenever a project has visual designs or mockups and you are moving from a spec to tickets (e.g., between /to-spec and /to-tickets), auditing design-to-code drift, or defining shared UI components and responsive rules—even if the user doesn't explicitly ask for a "UI contract".
---

# UI Contract

Bridge the gap between domain-focused specs (`/to-spec`) and vertical implementation tickets (`/to-tickets`) when visual prototypes or design docs exist.

Domain specs and vertical slices naturally focus on data models, APIs, and user stories. Without an explicit UI contract, foundation tickets under-build shared primitives, later tickets hand-roll duplicate controls, shell widgets (search bars, date pickers) end up dead, and global settings get persisted without being wired into consumers. This skill prevents that drift in one lightweight pass before tickets are created.

## Process

### 1. Audit Visual Sources & Resolve Contradictions
Inspect every visual reference in the repo (such as `.stitch/`, `design/`, `mockups/`, `DESIGN.md`, HTML prototypes, or screenshots) alongside the product spec.
- Check whether design docs and HTML/image prototypes actually agree. If a `DESIGN.md` describes a different visual style than the screen mockups, flag the conflict explicitly and state which source governs tokens vs. layout.
- Separate **real product scope** from **prototype chrome** (hardcoded demo numbers, fake automation badges, or placeholder links) so workers do not accidentally build dead UI or guess which features are real.

### 2. Define the Shared UI Primitive Inventory
List every interactive primitive required across screens so the foundation ticket builds them once instead of each feature slice hand-rolling raw HTML elements.
- Cover at minimum: `Dialog` / `Modal`, `Select` / `Dropdown`, `Switch` / `Toggle`, `Tabs`, `Progress`, `Badge`, `Avatar`, `Button`, `Input`, `Card`, and `Alert` / `Toast`.
- Specify the underlying mechanism (e.g., Radix UI / shadcn primitives or native `<dialog>` wrapper) and forbid duplicate inline implementations in feature tickets.

### 3. Assign Shell, Shared State & Modal Ownership
Global shell elements (topbars, sidebars, nav search inputs, global date/scope pickers, notification bells, user menus) often get rendered as static mockup HTML in Ticket 1 and ignored by later tickets, or duplicated locally inside individual pages.
- For every interactive element in the App Shell, assign exactly one state:
  - **Wired**: Name the URL param, context, or API that drives it, and which ticket owns the wiring.
  - **Removed / Deferred**: Explicitly instruct Ticket 1 to omit it rather than rendering a dead control.
- **Shared Filter & Modal Ownership**: Declare the single source of truth for cross-screen filters (e.g. URL query params or shared context for period/workspace scope) so pages never build duplicate local pickers, and name the canonical owner for shared modals (e.g. create/edit/confirm dialogs) triggered from multiple screens.
- Define responsive behavior for the shell upfront (e.g., sidebar collapse/drawer breakpoint on mobile viewports) so narrow screens are never squeezed by fixed desktop widths.

### 4. Map Screen & Widget Parity Checklists
For each route or modal in the spec, create a concise parity table comparing the visual prototype to the real implementation:
- **Layout & Grid**: Column proportions, card order, and responsive breakpoints.
- **Widgets Kept & Wired**: Exact controls, tabs, pagination style, and actions (e.g., clickable receipt preview/download on transaction rows).
- **Intentional Divergences**: Mockup widgets replaced or omitted due to real-app scope (e.g., replacing fake static metrics with real admin CRUD forms), so workers don't improvise randomly.

### 5. Enforce Cross-Cutting Ticket Dependencies
Before running `/to-tickets`, declare the dependency edges that vertical slicing usually misses:
- **Shared Primitives**: Foundation ticket blocks all UI feature tickets and must deliver the full primitive inventory.
- **Global Preferences / Settings**: Any ticket that persists cross-cutting settings (currency, default modes, notification toggles, limits) must either be **blocked by** all consumer tickets or paired with a final **Cross-Cutting Integration** ticket that wires and tests every setting end-to-end.
- **Verification**: Require the final E2E/verification ticket to exercise interactive controls (not just `toBeVisible()`), verify cross-cutting settings in consumers, and check both desktop and mobile viewports.

## Output Format

Maintain `docs/ui-contract.md` (or the project's docs directory) as a **living UI baseline**—use **repo-relative paths** for all prototype references, and **never** hardcode temporary `.scratch/` paths inside `docs/ui-contract.md` (reference the Parent Spec Issue `#...` if a tracker issue exists, or omit the spec path). When new screens or features are added in later batches, update `docs/ui-contract.md` **incrementally** (add/revise only the affected primitives, shell elements, and screen parity sections) rather than rewriting already-shipped screens. Use this structure:

```markdown
# UI & Integration Contract

## 1. Visual Source Precedence & Contradictions
- Governing sources and any resolved conflicts between design docs and mockups.

## 2. Shared UI Primitives (Foundation Ticket Scope)
| Primitive | Required Variants / Behavior | Notes |
| --- | --- | --- |

## 3. App Shell Ownership & Responsive Rules
| Shell Element | Status (`Wired` / `Omit`) | Owner Ticket | State / Behavior |
| --- | --- | --- | --- |
- Mobile / responsive breakpoint rules for sidebar and header.

## 4. Screen & Modal Parity Checklists
### <Screen / Route Name> (ref: <prototype path>)
- **Layout**: ...
- **Required Widgets & Interactions**: ...
- **Intentional Prototype Omissions / Replacements**: ...

## 5. Cross-Cutting Ticket Rules (For `/to-tickets`)
- Explicit blocking edges for Settings/Preferences, Shell wiring, and E2E interactive + mobile checks.
```

## Handoff to `/to-tickets` & Execution
After writing or updating the contract, pass it directly into `/to-tickets` so every generated ticket inherits the primitive inventory, shell ownership, screen parity notes, and blocking edges. Require `/to-tickets` to include a `References` section on **every** ticket (including foundation, modal, cross-cutting, and E2E verification tickets—not only 1-to-1 page tickets) pointing to the exact **repo-relative** prototype files (screenshots/HTML/mockups), `docs/ui-contract.md`, the Parent Spec Issue (or local feature spec), and relevant ADRs/glossary. During implementation, forward this skill (`--skill ui-contract`) alongside UI guidance skills to workers building or reviewing UI tickets.
