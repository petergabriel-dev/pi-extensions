---
id: ADR-0056
title: Paired-session harness gate
status: Active
date: 2026-11-26
decision: A harness session (Claude, Cursor, OpenCode, Codex) is read-only in a Pi project, outside its Build lease, only while it is paired with a live Pi session there or another live session claims the writer; otherwise the harness's own permissions apply. Bridge identity is always enforced, the gate fails closed, read-only Seatbelt denies signals leaving the sandbox, and Claude `/pi-*` commands are not model-invocable.
why: Gating every `.pi` project blocked plain harness use and headless tools such as Open Design on Pi-linked repos; pairing is the existing host-identity-bound signal that Pi is directing a session, so gating on it keeps Pi's read-only guarantee where Pi is in charge, at the cost of trusting Pi liveness and the harness's own permissions for unpaired sessions.
affects: agent/claude-bridge-client/pi-bridge-mcp.js, agent/claude-bridge-client/pi-readonly-hook.js, agent/claude-bridge-client/test-sessions.js, agent/codex-bridge-client/pi-codex-hook.js, agent/codex-bridge-client/test-pi-codex-hook.js, agent/cursor-bridge-client/cursor-readonly-hook.js, agent/cursor-bridge-client/test-cursor-readonly-hook.js, agent/opencode-bridge-client/pi-opencode-plugin.js, agent/opencode-bridge-client/test-opencode-plugin.js, agent/harness-commands/claude/pi-discuss.md, agent/harness-commands/claude/pi-plan.md, agent/harness-commands/claude/pi-build.md, agent/harness-commands/claude/pi-review.md, scripts/security-corpus.json, scripts/test-security-corpus.ts, docs/engineering/decisions/ADR-0001-pi-claude-bridge-boundary.md, docs/engineering/decisions/ADR-0045-cross-harness-permission-threat-model.md, docs/engineering/decisions/ADR-0048-security-regression-corpus.md
consequences: Harnesses work in Pi projects without Pi and paired sessions keep today's read-only behavior with one writer per project; Pi exit unpairs within five seconds, a model's own bridge call can pair it, Pi Off is no writer claim, unpaired agents are governed only by harness permissions, and shell from outside a project still skips its writer claim (F11).
readWhen: changing harnessAccess or bridge-dir trust rules, the gate order in a harness hook or plugin, pairing, presence liveness or writer claims, the read-only Seatbelt profile, Claude command frontmatter, or the security-corpus default state
supersedes: None
extends: ADR-0001, ADR-0045, ADR-0048, ADR-0051
---

# ADR-0056: Paired-session harness gate

## Decision

- `harnessAccess(projectRoot, identity)` in `agent/claude-bridge-client/pi-bridge-mcp.js` decides from one presence scan and never throws:
  - `free` when no live presence exists (heartbeat within `LIVE_TTL_MS`, five seconds), or when Pi is live but the identity is in no session's peers and no session claims the writer;
  - `lease` when the identity holds a valid Build lease under the ADR-0047 and ADR-0051 rules;
  - `gated` when the identity is a peer of any live session, or any live session claims the writer (Build mode or an unexpired lease, ADR-0051).
- It fails closed (`gated`) on a sessions read error; on a missing or invalid host identity while any live presence exists; when `sessions/` exists and the bridge root or `sessions/` is not a private (0700, non-symlink) directory; and when the bridge path cannot be inspected (any `lstat` error other than `ENOENT`/`ENOTDIR`). Pairing and writer claims also count non-strict presence, so a forged presence can only add gating. A bridge directory without `sessions/` (the older layout) holds no presence and is `free`.
- Every harness checks bridge identity first, then the gate:
  - Claude: bridge MCP branch, then `harnessAccess`; `lease` or `free` returns `{}`.
  - Codex: bridge branch, then `harnessAccess`; `lease` or `free` prints nothing.
  - Cursor: Pi bridge MCP keeps its `conversation_id` checks when `free`; other events allow when `free`; the holder keeps shell and `preToolUse` allow.
  - OpenCode: host `sessionID` overwrite on bridge calls, then an early return unless `gated`.
  - `gated` sessions keep the earlier read-only behavior unchanged.
- Dedicated edit targets in another Pi project: a `gated` target denies as before; a `lease` target keeps its earlier effect; a `free` target defers to the cwd decision. Cursor's target loop returns `null` instead of its trailing `allow()` when no target is leased, so a gated session cannot write through an ungated project.
- Pairing follows Pi liveness: Pi exit, crash, or sleep unpairs the session within five seconds. The read-only Seatbelt profile adds `(deny signal)` then `(allow signal (target same-sandbox))`, so a gated command cannot signal Pi or any process outside its sandbox while its own children still work. `(deny signal (target others))` was tried and does not block outside processes.
- Claude `pi-discuss`, `pi-plan`, `pi-build`, and `pi-review` templates carry `disable-model-invocation: true`: a human can type them, a model cannot run them to pair itself. Codex skills already set `allow_implicit_invocation: false`. A model's own bridge tool call still auto-pairs (`resolveTarget`).
- The security corpus default state pairs the column's identity with no lease; `lease: "none"` writes no presence. States `unpaired-pi-live`, `unpaired-writer-build`, and `unpaired-writer-lease` cover all four harness columns (ADR-0048).

## Why

- Open Design runs headless Claude against linked repos. All six linked repos contain `.pi/`, so every write was denied and Open Design fell back to `.patch` output. The gate keyed on "any `.pi` ancestor", not on whether Pi was directing the session.
- Pairing already binds a harness host identity to a live Pi session, so gating on it adds no state. One writer per project (ADR-0051) still holds for unpaired sessions, because any live writer claim gates them.
- Rejected: a per-project opt-out flag (new state that is easy to leave on); an Open Design-specific bypass (its headless Claude is indistinguishable from plain `claude`); durable pairing records that outlive Pi (they keep a session locked after Pi is gone and need cleanup); explicit-only pairing with no auto-pair on bridge calls (deferred; it changes bridge UX and is revisited if R2 is observed).
- Rejected: following Pi liveness without the signal deny. A live probe showed a sandboxed command could kill a separately started process, so a paired agent could kill Pi to drop its pairing.

## Evidence

Legend per ADR-0045: **E** = `verified-exec`, **C** = `code-read`, **N** = `not-verified`.

- Gate states and fail-closed cases per harness: state matrices in `test-sessions.js`, `test-pi-codex-hook.js`, `test-cursor-readonly-hook.js`, and `test-opencode-plugin.js` (no Pi, stale presence, unpaired in Discuss, another session's Build or lease, expired lease, non-strict presence, missing or invalid identity, non-private `sessions/`, forged bridge identity while ungated, ungated edit targets with a gated cwd); the older bridge layout, a sessions read error, and one sessions scan per `harnessAccess` in `test-sessions.js` **E**.
- Security corpus, both lanes: claude 99, cursor 99, opencode 103, codex 109 pass, 0 fail, 0 known gaps; 254 normal and 48 sandbox-disabled executions confined **E**.
- Signal deny: darwin test in `test-sessions.js` runs the wrapped profile; signalling an outside process fails, signalling an own child succeeds, and the outside process survives **E**.
- Self-invoke block: operator-verified in a scratch project whose command links to the edited template; typed command runs, the model neither lists nor invokes it **E**.
- Live acceptance, 2026-11-26, operator-reported with file and process state checked, Claude config temporarily pointed at the checkout and then restored: Open Design Claude writing into Hearth with no Pi allowed; with Pi in Discuss allowed; with Pi in Build denied; a `/pi-discuss`-paired Claude Code session had Write and unsandboxed Bash denied and its sandboxed `kill` of Pi blocked, and Pi stayed alive **E**.
- Found live: an older 0755 bridge directory without `sessions/` gated Hearth, focus, and budget-calendar with no Pi running; fixed in `8380459` with a regression test **E**.
- Pi's startup chmod of the bridge root and `sessions/` to 0700 (`ensurePrivateDir` in `agent/extensions/claude-bridge/index.ts`) **C**.
- Commits: `cab7213` (signal deny), `9637a33` Claude, `b8331c5` Codex, `5c59276` Cursor, `c3856fa` OpenCode, `a07ba4d` corpus states, `5dc7787` command frontmatter, `8380459` older-layout fix.

## Affects

Docs:

- `docs/engineering/decisions/ADR-0001-pi-claude-bridge-boundary.md`
- `docs/engineering/decisions/ADR-0045-cross-harness-permission-threat-model.md`
- `docs/engineering/decisions/ADR-0048-security-regression-corpus.md`

Code:

- `agent/claude-bridge-client/pi-bridge-mcp.js`
- `agent/claude-bridge-client/pi-readonly-hook.js`
- `agent/claude-bridge-client/test-sessions.js`
- `agent/codex-bridge-client/pi-codex-hook.js`
- `agent/codex-bridge-client/test-pi-codex-hook.js`
- `agent/cursor-bridge-client/cursor-readonly-hook.js`
- `agent/cursor-bridge-client/test-cursor-readonly-hook.js`
- `agent/opencode-bridge-client/pi-opencode-plugin.js`
- `agent/opencode-bridge-client/test-opencode-plugin.js`
- `agent/harness-commands/claude/pi-discuss.md`
- `agent/harness-commands/claude/pi-plan.md`
- `agent/harness-commands/claude/pi-build.md`
- `agent/harness-commands/claude/pi-review.md`
- `scripts/security-corpus.json`
- `scripts/test-security-corpus.ts`

## Consequences

- Good: Claude Code, Codex, Cursor, and OpenCode work in Pi projects without Pi, including headless Open Design runs on Pi-linked repos.
- Good: sessions Pi is directing keep the same read-only, sandbox, ask, and lease behavior; one writer per project still holds; no new state.
- Bad/risk (R1, accepted): a benign Pi exit, crash, or sleep unpairs a session within five seconds, so a formerly paired session can then write.
- Bad/risk (R2, accepted residual): a model that calls a bridge tool on its own while Pi is live auto-pairs and goes read-only. Revisit explicit pairing if observed.
- Bad/risk (R3, pre-existing): Pi Off is no writer claim, so Pi Off and an unpaired harness can both write.
- Bad/risk (R4, threat-model change): a prompt-injected unpaired harness agent can write in a Pi project under the harness's own permissions, as in any non-Pi repo (ADR-0045).
- Bad/risk: shell and path-less tools in a session whose cwd is outside a Pi project are not checked against that project's writer claim, so an unpaired outside session can still write during another session's Build (ADR-0045 F11).
- Bad/risk: Claude hook denials set `systemMessage` but no `permissionDecisionReason`, so headless clients such as Open Design and the model see only "Blocked by hook"; gated Claude sessions get an ask for `AskUserQuestion`. Both predate this ADR.
- Bad/risk: hosts on an older installed package keep gating every `.pi` project until the package is updated and `/harness` Install / repair is run.

## Read when

- changing `harnessAccess`, `bridgeDirsUntrusted`, pairing, presence liveness, or writer claims
- changing the gate order in a harness hook or plugin, or adding a harness
- changing the read-only Seatbelt profile
- changing Claude command frontmatter or Codex skill invocation settings
- changing the security-corpus default state or lease states

## Supersedes

- None. Extends ADR-0001 and ADR-0045 (harness read-only applies to gated sessions), ADR-0048 (default corpus state), and ADR-0051 (writer claims also gate unpaired sessions).
