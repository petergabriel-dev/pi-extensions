# Decisions

| ADR | Status | Summary | Read when |
|---|---|---|---|
| ADR-0001 | Active | Pi Claude Code bridge boundary |  |
| ADR-0002 | Superseded | Reliable Persistent-Memory Reconciliation |  |
| ADR-0003 | Superseded | Non-Blocking Reason-Aware Persistent-Memory Consolidation |  |
| ADR-0004 | Superseded | Pi Subagents | changing subagent sessions, role definitions, agent-definition discovery or precedence, nested spawning, concurrency, workflow gating, browser proxies, or parent/child isolation |
| ADR-0005 | Superseded | Pinned Default Persistent-Memory Model Resolution |  |
| ADR-0006 | Superseded | Chunked Persistent-Memory Reconciliation |  |
| ADR-0007 | Active | Workflow modes direct subagent delegation by prompt | Changing workflow-mode saved-plan Build delegation, worker slicing, nested-worker lane policy, or task verification and commit flow. |
| ADR-0008 | Superseded | Persistent-memory reconcile connection ownership and observability |  |
| ADR-0009 | Superseded | Bridge staging validity and malformed quarantine |  |
| ADR-0010 | Active | Global subagent idle timeout with max-total backstop | Changing subagent RPC event activity, tool-open idle handling, parked-child policy, timeout settings, or timeout debugging |
| ADR-0011 | Superseded | Per-Candidate Persistent-Memory Reconciliation |  |
| ADR-0012 | Active | Per-mode ponytail lazy-senior-dev reflex |  |
| ADR-0013 | Superseded | Manual Single-Writer Persistent-Memory Consolidation | changing persistent-memory lifecycle hooks, /memory consolidate/recover/reconcile, staging cleanup, dead-letter recovery, reinforcement, or mode-transition reminders |
| ADR-0014 | Superseded | Persistent Memory Inherits Session Model | changing persistent-memory model calls, save_to_memory, /memory consolidate/reconcile, model selection, settings persistence, or ADR-0005 history |
| ADR-0015 | Superseded | Agent-Driven Persistent-Memory Save Turn | changing `/memory` modal Consolidate, save_to_memory, persistent-memory write invariants, missed-tool nudges, or ADR-0013 manual consolidation flow |
| ADR-0016 | Active | Memory = engineering-docs plus user-global personal memory | changing /notes promote, /remember, memory capture or recall, bridge recall/capture behavior, personal-memory injection, engineering-docs memory boundaries, or persistent-memory history |
| ADR-0017 | Active | Indexed user-global personal memory | changing personal-memory storage, guided /remember, remember slug upsert, recall_memory, recall_memory_entry, save_memory, or legacy ~/.pi/memory.md migration |
| ADR-0018 | Active | Engineering docs root spokes | changing engineering-docs init/check, manifest.generated, AGENTS.md/CLAUDE.md generation, or marker-block merge behavior |
| ADR-0019 | Active | Multi-harness bridge and Cursor parity | changing bridge protocol fields, adding new harness clients, changing Cursor hooks/templates, changing read-only enforcement, or extending ADR-0001 bridge boundaries |
| ADR-0020 | Superseded | Durable workflow plan store |  |
| ADR-0021 | Superseded | Session-branch workflow plans |  |
| ADR-0022 | Active | Network-allowed read-only Review sandbox | changing Review mode command policy, sandbox wrapping, fallback behavior, or GitHub review workflows |
| ADR-0023 | Active | Workspace source and runtime separation | changing package resources or allowlists, dependencies, launcher flags, repository/runtime ownership, project agent discovery, ignored state, npm installation, or migration policy |
| ADR-0024 | Superseded | Design mode and design docs root | changing Design prompts, design scaffolds, token parsing, preview themes, base-library guidance, build prompt composition, frontend component guidance, or bridge prompt recall |
| ADR-0025 | Active | Workflow mode announcement channel | changing workflow-mode prompt composition, mode transitions, before_agent_start messages, tool block reasons, compaction behavior, or provider continuation/cache behavior |
| ADR-0026 | Active | Session-scoped workflow plan files and task tracking | changing /plan save/select/view/clear, plan-file paths or retention, task seeding/ticking, workflow markers, bridge plan access, or session ancestry semantics |
| ADR-0027 | Active | Static host access and agent-directory injection | changing Pi host imports, agent-directory or plan/memory path resolution, extension test isolation, or workspace package checks |
| ADR-0028 | Active | Title-addressable workflow plan task ticks | changing workflow_plan_tick, task reference resolution, tracker recovery, workflow markers, CustomMessage conversion, prompt-cache behavior, or bridge plan tools |
| ADR-0029 | Active | Consolidated extension dev tooling | changing runtime extension boundaries, root or nested package tooling, bootstrap, extension tests/typechecks, Pi host development dependency versions, or workspace manifest checks |
| ADR-0030 | Active | Agent-driven browser verification | changing browser tools, Chromium or playwright-core setup, browser profile/lifecycle, console/network capture, page actions, screenshot handling, cross-harness `playwright-cli` guidance, or browser package tests |
| ADR-0031 | Active | Subagent browser access | changing browser page ownership, browser:* proxy events, subagent browser tools, explorer capability validation, or workflow-mode browser gating |
| ADR-0032 | Active | Ask-user-question UI serialization | changing ask_user_question modes, question UI ownership, queue or cancellation semantics, root test registration, worker extension loading, workflow-mode prompt composition, or question routing |
| ADR-0033 | Active | Pi-independent Cursor kit | changing Cursor commands, hooks, ADR skill, root spoke ownership, docs write-back workflow, or cross-harness bridge boundaries |
| ADR-0034 | Superseded | Async out-of-process subagents | changing async child launch, IPC framing/auth, loadout resume, cmux transport, nested agent policy, browser proxy transport, ownership locks, progress, or parked-child timeout behavior |
| ADR-0035 | Active | Ask-user-question defer-to-next-turn compaction | changing ask_user_question context defer, answer batching, queue drain or abort behavior, resume delivery, or Pi host compaction assumptions |
| ADR-0036 | Active | Fail-closed subagent toolset policy | changing subagent tool validation, browser proxy loadouts, agent definitions, or workflow-mode launch gates |
| ADR-0037 | Active | Design token adherence advisory on source writes | changing design-token parsing, source-write result handling, advisory scope or formatting, design-manifest permissions, or exact-match guidance |
| ADR-0038 | Active | RPC-mode subagent transport | Changing RPC child launch/readiness, parent project-trust mirroring, trusted child resource loading, or extension isolation, result or failure receipt and nextTurn fallback, shutdown failure suppression, canonical ownership identity, live steering, child-question relay, `/agents` buffering/overlay, role effort defaults, stderr diagnostics, IPC token authentication, nested spawn/browser routing, event tails, lifecycle cleanup, or idle/max-total timeout behavior |
| ADR-0039 | Active | Interactive subagent overlay and question relay | Changing child-question routing, owner-scoped item buffering, `/agents`, live steering, or parent `nextTurn` notes |
| ADR-0040 | Active | Single question UI owner | Changing question UI ownership, child relay events, FIFO or source-scoped cancellation, RPC child dialogs, or the /agents gate |
| ADR-0041 | Active | Multi-session bridge and peer chat | changing bridge ownership, pairing, peer routing, delivery, wake behavior, or adding a harness peer. |
| ADR-0042 | Active | Design reference directory convention | changing design reference discovery, ingestion, pull snapshots, prompt trust boundaries, manifest gates, or scaffold behavior |
| ADR-0043 | Active | Harness build lease and OpenCode integration | changing harness mutation enforcement, lease ownership or lifecycle, OpenCode bridge integration, or harness command packaging |
| ADR-0044 | Active | Pi-owned global harness setup | changing `/harness`, user-global harness setup, install manifests, command packaging, or startup health checks |
| ADR-0045 | Active | Cross-harness permission threat model and policy states | changing bridge lease acquisition or release, harness hooks, harness setup hook registration, shell policy, sandbox profiles, foreign MCP gating, subagent toolset validation, Review posting confirmation, or shared security-corpus findings |
| ADR-0046 | Active | Cross-harness tool classification and deny-unknown policy | changing harness read allowlists, Cursor shell classification, Claude PreToolUse registration or fail-closed behavior, foreign MCP gating, OpenCode execute-hook policy, or Pi's no-sandbox Discuss/Plan fallback |
| ADR-0047 | Active | Human-approved harness Build lease | changing bridge Build authorization, lease expiry or revocation, harness identity binding, holder-only task ticks, Pi approval UI, or TUI input-isolation assumptions |
| ADR-0048 | Active | Shared adversarial security regression corpus | Changing corpus schema or loader, installed hook/plugin execution, mutation oracle, known-gap convention, or security CI lanes. |
| ADR-0049 | Active | Plan-owned frontend specifications without Design mode | changing workflow modes, frontend plan specs, design-doc write gates, tick notes, visual verification, or Open Design references |
| ADR-0050 | Active | Bundled design skills and cross-harness export | changing bundled skill content, provenance or licenses, package skill inventory, `/harness` skill links, or cross-harness visual verification |
| ADR-0051 | Active | Presence-derived project-wide single writer | changing Build lease scope, presence schema or liveness, the workflow-modes build-guard, Pi Build tool gating, holdsBuildLease, or adding a lock or tie-break between Pi sessions |
| ADR-0052 | Active | Codex harness peer for CLI and desktop app | changing the Codex hook, Codex tool allowlists or identity injection, Codex `/harness` setup (hooks.json, config.toml table, skills), Codex skills, or the Codex security-corpus column |
| ADR-0053 | Active | Redesign precedence, code-scoped ponytail, and plan-owned creative direction | changing ponytail wording in any mode, redesign detection, Redesign target or Design delta fields, component contract fields, reference precedence or snapshots, design-skill references, impeccable playbooks, or Build frontend verification |
| ADR-0054 | Active | Bridge request lifecycle and budgeted recall | changing the bridge request directories, claim or replay rules, scan overlap, client deadlines or retries, outcome codes, recall shape or budget, recall ranking, the health ring, or the bridge e2e |
| ADR-0055 | Active | Execution-aware review of saved-plan tasks | changing tick commit or author fields, Build evidence capture, subagent run summaries, evidence bundles or their GC, redaction, reviews.jsonl, finding validation, review states, the /review command, the review bridge operations or recall mode, or the pi-review harness templates |
| ADR-0056 | Active | Paired-session harness gate | changing harnessAccess or bridge-dir trust rules, the gate order in a harness hook or plugin, pairing, presence liveness or writer claims, the read-only Seatbelt profile, Claude command frontmatter, or the security-corpus default state |
