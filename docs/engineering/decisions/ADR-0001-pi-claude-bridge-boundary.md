---
id: ADR-0001
title: Pi Claude Code bridge boundary
status: Active
date: 2026-05-26
updated: 2026-11-26
---

# ADR-0001: Pi Claude Code bridge boundary

## Decision

- Pi remains source of truth for engineering docs validation, discussion notes, personal memory recall, and build handoff.
- Project memory is engineering docs; personal cross-repo memory is indexed `~/.pi/memory/` per ADR-0016 and ADR-0017.
- Claude Code is a read-only planning client in a Pi project while it is gated (paired with a live Pi session there, or another session claims the writer; ADR-0056), unless its hook-supplied session identity holds a fresh Pi Build lease per ADR-0043. An ungated session uses Claude Code's own permissions.
- Claude Code side talks to Pi through a small file protocol under `<project>/.pi/memory/bridge/` and imports no Pi internals.
- The Pi bridge extension is the only Pi-coupled layer and reuses real sibling extension functions.
- `capture_note` updates live discussion notes through the event bus and never writes retired memory queues.
- `recall_memory` returns engineering docs, compact `~/.pi/memory/MEMORY.md` index, workflow prompts, and saved-plan context; it does not read retired private memory indexes. Since ADR-0054 the docs and index entries are query-ranked within a size budget, and the request lifecycle follows ADR-0054.
- A live active Pi session is required for bridge use; bridge tools fail loudly when Pi is not running or bridge heartbeat is stale.
- Without a matching lease, a gated Claude Code session has mutation tools denied and Bash structurally sandboxed or denied closed; ADR-0043 defines the lease-scoped exception.

## Why

- Live Notes visibility is core user value: notes captured from Claude Code must appear in the active Pi session.
- Project memory belongs in engineering docs so humans and non-Pi tools can read it.
- Personal memory is host-loaded from an indexed markdown store, not extracted by model behavior.
- Pi owns Build authorization, saved plans, and task progress; a harness session Pi is directing mutates only under the lease in ADR-0043, and an unpaired session is outside Pi's direction (ADR-0056).
- Fail-loud behavior prevents users from believing memory/notes/plans were captured when Pi was not active.
- One active bridge session per project avoids duplicate file watchers processing the same request stream.

## Alternatives rejected

- Direct Claude Code project-memory parsing outside Pi: rejected because docs validation, workflow prompts, saved plans, and Notes widget state belong to live Pi.
- Silent capture queue for later Pi startup: rejected because it breaks live Notes visibility and can mislead users.
- Claude Code write/edit in Pi projects with prompt-only guard: rejected because model instructions are not enforcement.
- Model-driven memory extraction as a reliability boundary: rejected by E2E; gpt-5.5 can skip mandatory tool calls.
- Bootstrap non-Pi projects in v1: rejected to keep v1 focused on existing Pi projects and active session bridge reliability.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/dev-workflow.md`
- `docs/engineering/invariants.md`
- `docs/engineering/traps.md`
- `docs/engineering/decisions/ADR-0016-memory-engineering-docs-and-personal-memory.md`
- `docs/engineering/decisions/ADR-0017-indexed-personal-memory.md`

Code:

- `agent/extensions/claude-bridge/index.ts`
- `agent/extensions/personal-memory/index.ts`
- `agent/extensions/personal-memory/store.ts`
- `agent/claude-bridge-client/pi-bridge-mcp.js`
- `agent/claude-bridge-client/pi-readonly-hook.js`
- `agent/claude-bridge-client/test-core-protocol.js`
- `agent/extensions/workflow-modes/index.ts`
- `agent/extensions/discussion-notes.ts`
- `agent/extensions/engineering-docs/filesystem.ts`

User-level Claude paths (command templates ship under `agent/harness-commands/claude/`; symlink setup is in `dev-workflow.md`):

- `~/.claude/commands/discuss.md`
- `~/.claude/commands/plan.md`
- `~/.claude/settings.json`

## Consequences

- Good: Claude Code can discuss/plan and perform lease-scoped Build using Pi docs, Notes, personal memory, and workflow prompts while Pi retains plan and task-progress ownership.
- Good: `capture_note` remains live and visible without coupling to retired memory queues.
- Good: `recall_memory` survives deletion of the retired memory subsystem.
- Good: read-only enforcement is structural, not prompt-based.
- Bad/risk: since ADR-0056 an unpaired Claude Code session in a Pi project writes under Claude Code's own permissions; read-only applies only while Pi is directing the session.
- Good: core protocol tests can be separated from model compliance acceptance tests.
- Bad/risk: users must keep Pi running/focused in the target project for v1.
- Bad/risk: model compliance is still behavioral for Claude slash-command habits; acceptance must verify actual capture/save-plan tool use.
- Bad/risk: multiple Pi sessions in one project are not supported in v1.

## Read when

- changing bridge capture or recall behavior
- changing personal-memory or engineering-docs memory boundaries
- changing Claude Code `/discuss` or `/plan` commands
- changing bridge request/response protocol
- changing Claude Code read-only hooks
- changing Cursor bridge hooks/templates or multi-harness clients
- changing workflow-modes plan save/build handoff

## Extended by

- ADR-0019
- ADR-0041
- ADR-0043
- ADR-0056

## Supersedes

- None
