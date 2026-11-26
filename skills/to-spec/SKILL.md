---
name: to-spec
description: "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed."
disable-model-invocation: true
---

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user; just synthesize what you already know.

The issue tracker and triage label vocabulary may be configured via `/setup-matt-pocock-skills`. If not explicitly configured, check whether the repo has a real tracker available (e.g., `gh repo view` for GitHub Issues) and publish there by default; only fall back to local `.scratch/<feature-slug>/spec.md` if no remote tracker is available or the user asks for local-only mode.

## Process

1. Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching.

2. Sketch out the seams at which you're going to test the feature. Existing seams should be preferred to new ones. Use the highest seam possible. If new seams are needed, propose them at the highest point you can. The fewer seams across the codebase, the better - the ideal number is one.

Check with the user that these seams match their expectations.

3. Write the spec using the template below, scoped to the **current feature, epic, or design batch** (do not bloat one monolithic `docs/spec.md` across future releases).
   - **Real issue tracker (GitHub, Linear, …):** Publish the spec as an issue on the tracker and apply the `ready-for-agent` triage label (no additional triage needed). The tracker issue **is** the spec—do **not** commit a duplicate `docs/spec.md` file in the repository.
   - **Local-only tracker:** Write the spec to `.scratch/<feature-slug>/spec.md` so it remains cleanly scoped to that feature batch.

<spec-template>

## Problem Statement

The problem that the user is facing, from the user's perspective.

## Solution

The solution to the problem, from the user's perspective.

## User Stories

A LONG, numbered list of user stories. Each user story should be in the format of:

1. As an <actor>, I want a <feature>, so that <benefit>

<user-story-example>
1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending
</user-story-example>

This list of user stories should be extremely extensive and cover all aspects of the feature.

## Implementation Decisions

A list of implementation decisions that were made. This can include:

- The modules that will be built/modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

Do NOT include specific **implementation** file paths or code snippets (e.g., `src/...` paths). They may end up being outdated very quickly.

Exception:
- If a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it within the relevant decision and note briefly that it came from a prototype. Trim to the decision-rich parts, not a working demo, just the important bits.
- If the project has **source-of-truth design or architecture artifacts** (such as visual prototypes/screenshots/HTML mockups, `DESIGN.md`, a UI contract, domain glossary, or ADRs), reference those governing artifacts using **repo-relative paths** (never machine-specific absolute paths) so downstream `/ui-contract` and `/to-tickets` passes stay anchored to them.

## Testing Decisions

A list of testing decisions that were made. Include:

- A description of what makes a good test (only test external behavior, not implementation details)
- Which modules will be tested
- Prior art for the tests (i.e. similar types of tests in the codebase)

## Out of Scope

A description of the things that are out of scope for this spec.

## Further Notes

Any further notes about the feature.

</spec-template>
