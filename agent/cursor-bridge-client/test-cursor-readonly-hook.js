#!/usr/bin/env node
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const hook = path.resolve(__dirname, "cursor-readonly-hook.js");
const { classifyShell, classifyMcp, classifyTool, findPiProjectRoot } = require(hook);
const bridgeClient = require("../claude-bridge-client/pi-bridge-mcp.js");
const CURSOR = { harness: "cursor", id: "cursor-conversation-1" };
const LEASE_TTL_MS = 4 * 60 * 60 * 1000;

function leaseFixture(overrides = {}) {
	const grantedAt = Date.now();
	return { ...CURSOR, planId: "plan-1", grantedAt, expiresAt: grantedAt + LEASE_TTL_MS, ...overrides };
}

// Pi project with a live Pi session this conversation is paired with, no lease: the gated read-only path.
function tempPiProject() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-hook-"));
	fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
	addLeasePresence(root, { buildLease: null });
	return root;
}

function addLeasePresence(root, { paired = true, peer = CURSOR, mode = "plan", piSessionId = "pi-cursor-session", heartbeatAt = new Date().toISOString(), buildLease = leaseFixture() } = {}) {
	const paths = bridgeClient.bridgePaths(root, piSessionId);
	for (const dir of [paths.root, paths.sessions, paths.namespace, paths.requests, paths.responses, paths.processed]) {
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		fs.chmodSync(dir, 0o700);
	}
	const startedAt = new Date().toISOString();
	fs.writeFileSync(paths.presence, JSON.stringify({
		schemaVersion: 2,
		piSessionId,
		name: "cursor test",
		mode,
		pid: process.pid,
		startedAt,
		heartbeatAt,
		peers: paired ? [{ ...peer, pendingCount: 0, inboundPendingCount: 0 }] : [],
		...(buildLease ? { buildLease } : {}),
	}), { mode: 0o600 });
	fs.chmodSync(paths.presence, 0o600);
	return paths;
}

function run(input, raw, env = process.env, cwd = undefined) {
	const out = cp.spawnSync("node", [hook], { input: raw ?? JSON.stringify(input), encoding: "utf8", env, cwd });
	assert.equal(out.status, 0, out.stderr);
	return JSON.parse(out.stdout || "{}");
}

function assertPermission(result, expected) {
	assert.equal(result.permission, expected);
	assert.equal("decision" in result, false);
	assert.equal("message" in result, false);
	if (expected !== "allow") {
		assert.equal(typeof result.user_message, "string");
		assert.equal(typeof result.agent_message, "string");
	}
}

function test(name, fn) {
	try {
		fn();
		console.log(`PASS ${name}`);
	} catch (error) {
		console.error(`FAIL ${name}: ${error.stack || error.message}`);
		process.exitCode = 1;
	}
}

test("mutating shell classified deny", () => {
	assert.equal(classifyShell("echo x > file.txt").permission, "deny");
	assert.equal(classifyShell("rm -rf tmp").permission, "deny");
	const root = tempPiProject();
	const result = run({ event: "beforeShellExecution", cwd: root, command: "echo x > file.txt" });
	assertPermission(result, "deny");
});

test("read-only shell allowed", () => {
	assert.equal(classifyShell("rg bridge agent").permission, "allow");
	const root = tempPiProject();
	const result = run({ event: "beforeShellExecution", cwd: root, command: "rg bridge agent" });
	assertPermission(result, "allow");
});

test("ambiguous shell asks", () => {
	const root = tempPiProject();
	const result = run({ event: "beforeShellExecution", cwd: root, command: "node script.js" });
	assertPermission(result, "ask");
});

test("quoted separators stay inside one read segment", () => {
	assert.equal(classifyShell("rg 'a|b' agent").permission, "allow");
	assert.equal(classifyShell('rg "a;b" agent').permission, "allow");
	assert.equal(classifyShell("rg 'cost$' agent").permission, "allow");
});

test("every chained segment must be an allowlisted read", () => {
	assert.equal(classifyShell("rg bridge agent | head").permission, "allow");
	assert.equal(classifyShell("pwd; git status --short").permission, "allow");
	assert.equal(classifyShell("git log -1 --oneline").permission, "allow");
	for (const command of [
		"ls && python3 -c pass",
		"find . -delete",
		"cat script.sh | bash",
		"git diff --output=out.patch",
		"ls;",
	]) assert.equal(classifyShell(command).permission, "ask", command);
});

test("hidden writer flags ask", () => {
	for (const command of [
		"sort -o out.txt input.txt",
		"sort --output=out.txt input.txt",
		"uniq input.txt out.txt",
		"tree -o out.txt",
		"rg --pre ./hook pattern .",
		"find . -exec echo {} +",
		"find . -fprint out.txt",
		"file -C",
		"sed -n 1,5p file",
		"awk '{print}' file",
		"git -c core.pager=cat log",
		"git log --output=out.txt",
		"git diff --ext-diff",
		"/bin/ls -la",
	]) assert.equal(classifyShell(command).permission, "ask", command);
});

test("only safe-listed flags pass for rg, sort, uniq, find, tree, and git", () => {
	// Review findings: writers and executors missed by bad-flag lists.
	for (const command of [
		"rg --hostname-bin=make x .",
		"rg --hostname-bin make x .",
		"rg -z pattern .",
		"rg --pre-glob '*.gz' x .",
		"sort --o README.md seed.txt",
		"sort --outp=x y",
		"sort -S 1K --compress-program=make f",
		"sort -T /tmp f",
		"sort -ro out f",
		"uniq - out.txt",
		"uniq -- - out.txt",
		"uniq -c a b",
		"find . -fprint0 out",
		"find . -fprintf out %p",
		"find . -okdir echo +",
		"tree -R",
		"tree -H . -o out.html",
		"git log -c",
		"git log --textconv",
		"git show --show-signature",
		"git diff --no-index a b",
		"git log --format",
		"rg -e --pre x .",
	]) assert.equal(classifyShell(command).permission, "ask", command);
	// Common safe forms stay allowed.
	for (const command of [
		"rg -n --hidden -g '*.ts' pattern agent",
		"rg -iC2 --type js pattern",
		"rg --files",
		"sort -rn -k2,2 data.txt",
		"sort -t, -k1 file",
		"uniq -c",
		"uniq input.txt",
		"uniq -",
		"find . -name '*.ts' -type f -maxdepth 2",
		"find . -path ./node_modules -prune -o -print",
		"tree -L 2 -I node_modules",
		"tree -aL 2 --dirsfirst",
		"git log --oneline -5",
		"git log -n 10 --stat --format=%H",
		"git diff --cached --name-only",
		"git show -s HEAD~1",
		"git status --short -b",
		"git blame -w -L 10,20 file.ts",
	]) assert.equal(classifyShell(command).permission, "allow", command);
});

test("unquoted globs ask because expansion happens after classification", () => {
	for (const command of ["uniq *.txt", "rg x *", "sort -- *", "cat src/*.ts", "ls [ab]*", "ls file?.md", "rg x | uniq *"]) {
		assert.equal(classifyShell(command).permission, "ask", command);
	}
	for (const command of ['rg x "*"', "rg 'a[bc]'", "find . -name '*.ts'", "rg -g '*.md' x", "rg x \\*"]) {
		assert.equal(classifyShell(command).permission, "allow", command);
	}
});

test("dynamic and nested shell syntax asks", () => {
	for (const command of [
		"rg $(cat list) .",
		"rg `cat list` .",
		'rg "$(cat list)" .',
		"cat < file",
		"(ls)",
		"{ ls }",
		"ls\ngit status",
	]) assert.equal(classifyShell(command).permission, "ask", command);
});

test("mutating non-bridge MCP denied while Pi bridge allowed", () => {
	const root = tempPiProject();
	assert.equal(classifyMcp({ mcp_server_name: "filesystem", mcp_tool_name: "write_file" }).permission, "deny");
	assert.equal(classifyMcp({ mcp_server_name: "github", mcp_tool_name: "merge_pull_request" }).permission, "ask");
	assertPermission(run({ event: "beforeMCPExecution", cwd: root, mcp_server_name: "filesystem", mcp_tool_name: "write_file" }), "deny");
	const bridgeArgs = { sessionId: CURSOR.id, harness: "cursor" };
	assertPermission(run({ event: "beforeMCPExecution", cwd: root, conversation_id: CURSOR.id, mcp_server_name: "pi-claude-bridge", mcp_tool_name: "save_plan", tool_input: bridgeArgs }), "allow");
	assertPermission(run({ event: "beforeMCPExecution", cwd: root, conversation_id: CURSOR.id, mcp_server_name: "pi-claude-bridge", mcp_tool_name: "recall_memory", tool_input: JSON.stringify(bridgeArgs) }), "allow");
});

test("bridge MCP identity binds to Cursor conversation_id", () => {
	const root = tempPiProject();
	const call = (overrides = {}) => run({
		event: "beforeMCPExecution",
		cwd: root,
		conversation_id: CURSOR.id,
		mcp_server_name: "pi-claude-bridge",
		tool_name: "recall_memory",
		tool_input: { sessionId: CURSOR.id, harness: "cursor" },
		...overrides,
	});
	assertPermission(call(), "allow");
	assertPermission(call({ tool_input: JSON.stringify({ sessionId: CURSOR.id, harness: "cursor" }) }), "allow");
	// An identity refusal names the calling conversation's own (safe) id so its model can
	// retry; the decision itself never changes.
	const hint = `Use sessionId "${CURSOR.id}" and harness "cursor", then retry.`;
	for (const [label, overrides] of [
		["missing sessionId", { tool_input: { harness: "cursor" } }],
		["probe sessionId", { tool_input: { sessionId: "unknown", harness: "cursor" } }],
		["mismatched sessionId", { tool_input: { sessionId: "other-conversation", harness: "cursor" } }],
		["wrong harness", { tool_input: { sessionId: CURSOR.id, harness: "claude" } }],
		["unparseable args", { tool_input: "{not json" }],
		["array args", { tool_input: "[]" }],
	]) {
		const result = call(overrides);
		assertPermission(result, "deny");
		assert.match(result.user_message, /Pi bridge MCP/, label);
		assert.ok(result.user_message.includes(hint), `${label}: user_message names the id`);
		assert.ok(result.agent_message.includes(hint), `${label}: agent_message names the id`);
	}
	// An unsafe conversation_id is never echoed.
	const unsafe = call({ conversation_id: "../bad" });
	assertPermission(unsafe, "deny");
	assert.match(unsafe.user_message, /Pi bridge MCP/);
	assert.ok(!unsafe.user_message.includes("../bad") && !unsafe.agent_message.includes("../bad"), "an unsafe id is not echoed");
	assert.ok(!unsafe.agent_message.includes("Use sessionId"), "no retry hint without a safe id");
});

test("preToolUse denies Write before bytes reach disk", () => {
	const root = tempPiProject();
	const file = path.join(root, "note.txt");
	fs.writeFileSync(file, "original\n", "utf8");
	const result = run({ event: "preToolUse", cwd: root, tool_name: "Write", tool_input: { path: file, content: "changed\n" } });
	assertPermission(result, "deny");
	assert.match(result.user_message, /Write tool/);
	assert.equal(fs.readFileSync(file, "utf8"), "original\n");
});

test("live lease allows Cursor shell and tools while leaving MCP policy unchanged", () => {
	const root = tempPiProject();
	const paths = addLeasePresence(root);
	const file = path.join(root, "note.txt");
	fs.writeFileSync(file, "original\n", "utf8");
	assertPermission(run({ event: "beforeShellExecution", cwd: root, conversation_id: CURSOR.id, command: "echo changed > note.txt" }), "allow");
	assertPermission(run({ event: "preToolUse", cwd: root, conversation_id: CURSOR.id, tool_name: "Write", tool_input: { path: file, content: "changed\n" } }), "allow");
	assertPermission(run({ event: "preToolUse", cwd: root, conversation_id: CURSOR.id, tool_name: "Edit" }), "allow");
	assertPermission(run({ event: "preToolUse", cwd: root, conversation_id: CURSOR.id, tool_name: "apply_patch" }), "allow");
	assertPermission(run({ event: "beforeMCPExecution", cwd: root, conversation_id: CURSOR.id, mcp_server_name: "pi-claude-bridge", tool_name: "send_message", tool_input: { sessionId: CURSOR.id, harness: "cursor" } }), "allow");
	assertPermission(run({ event: "beforeMCPExecution", cwd: root, conversation_id: CURSOR.id, mcp_server_name: "pi-claude-bridge", tool_name: "send_message", tool_input: { sessionId: "forged-conversation", harness: "cursor" } }), "deny");
	assertPermission(run({ event: "beforeMCPExecution", cwd: root, conversation_id: CURSOR.id, mcp_server_name: "filesystem", mcp_tool_name: "write_file" }), "deny");
	assert.equal(fs.readFileSync(file, "utf8"), "original\n");
	assert.deepEqual(fs.readdirSync(paths.requests), []);
});

test("lease holder blocked by another session's Build is told to release it there", () => {
	const root = tempPiProject();
	addLeasePresence(root);
	const other = bridgeClient.bridgePaths(root, "pi-other-build");
	for (const dir of [other.namespace, other.requests, other.responses, other.processed]) {
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		fs.chmodSync(dir, 0o700);
	}
	const now = new Date().toISOString();
	fs.writeFileSync(other.presence, JSON.stringify({ schemaVersion: 2, piSessionId: "pi-other-build", name: "other", mode: "build", pid: process.pid, startedAt: now, heartbeatAt: now, peers: [] }), { mode: 0o600 });
	fs.chmodSync(other.presence, 0o600);
	for (const input of [
		{ event: "beforeShellExecution", cwd: root, conversation_id: CURSOR.id, command: "echo changed > note.txt" },
		{ event: "preToolUse", cwd: root, conversation_id: CURSOR.id, tool_name: "Edit" },
	]) {
		const result = run(input);
		assertPermission(result, "deny");
		assert.match(result.agent_message, /Project writer held by Pi session pi-other \(Build mode\); release it in that Pi session with \/build-lease release/);
		assert.doesNotMatch(result.agent_message, /Use Pi \/mode build/);
	}
});

test("non-holder lease does not bypass Cursor shell or tool denial", () => {
	const root = tempPiProject();
	addLeasePresence(root, { buildLease: leaseFixture({ id: "another-conversation" }) });
	assertPermission(run({ event: "beforeShellExecution", cwd: root, conversation_id: CURSOR.id, command: "echo x > file.txt" }), "deny");
	assertPermission(run({ event: "preToolUse", cwd: root, conversation_id: CURSOR.id, tool_name: "Write" }), "deny");
	assertPermission(run({ event: "preToolUse", cwd: root, conversation_id: CURSOR.id, tool_name: "Edit" }), "deny");
});

test("missing or invalid conversation_id keeps Cursor deny behavior", () => {
	const root = tempPiProject();
	addLeasePresence(root);
	for (const conversation_id of [undefined, "../bad"]) {
		assertPermission(run({ event: "beforeShellExecution", cwd: root, conversation_id, command: "echo x > file.txt" }), "deny");
		assertPermission(run({ event: "preToolUse", cwd: root, conversation_id, tool_name: "Write" }), "deny");
	}
});

test("unpaired Cursor lease does not bypass denial; a stale one unpairs (free)", () => {
	const unpairedRoot = tempPiProject();
	addLeasePresence(unpairedRoot, { paired: false });
	assertPermission(run({ event: "preToolUse", cwd: unpairedRoot, conversation_id: CURSOR.id, tool_name: "Write" }), "deny");
	const staleRoot = tempPiProject();
	addLeasePresence(staleRoot, { heartbeatAt: new Date(Date.now() - 6_000).toISOString() });
	assertUngated(staleRoot);
});

test("expired or missing-expiry Cursor lease does not bypass denial", () => {
	const expiredRoot = tempPiProject();
	addLeasePresence(expiredRoot, { buildLease: leaseFixture({ grantedAt: Date.now() - 10_000, expiresAt: Date.now() - 1_000 }) });
	assert.equal(bridgeClient.holdsBuildLease(expiredRoot, CURSOR), false);
	assertPermission(run({ event: "beforeShellExecution", cwd: expiredRoot, conversation_id: CURSOR.id, command: "echo x > file.txt" }), "deny");
	assertPermission(run({ event: "preToolUse", cwd: expiredRoot, conversation_id: CURSOR.id, tool_name: "Write" }), "deny");

	const legacyRoot = tempPiProject();
	const { expiresAt, ...legacy } = leaseFixture();
	addLeasePresence(legacyRoot, { buildLease: legacy });
	assert.equal(bridgeClient.holdsBuildLease(legacyRoot, CURSOR), false);
	assertPermission(run({ event: "beforeShellExecution", cwd: legacyRoot, conversation_id: CURSOR.id, command: "echo x > file.txt" }), "deny");
	assertPermission(run({ event: "preToolUse", cwd: legacyRoot, conversation_id: CURSOR.id, tool_name: "Edit" }), "deny");
});

// --- session gate (ADR-0056): read-only only while paired with live Pi or facing another writer claim
function bareProject() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-hook-"));
	fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
	return root;
}

// Not gated: shell, tools, and foreign MCP pass; Pi bridge identity is still enforced.
function assertUngated(root) {
	for (const input of [
		{ event: "beforeShellExecution", command: "echo changed > note.txt" },
		{ event: "preToolUse", tool_name: "Write", tool_input: { path: path.join(root, "note.txt"), content: "x" } },
		{ event: "preToolUse", tool_name: "Edit" },
		{ event: "beforeMCPExecution", mcp_server_name: "filesystem", mcp_tool_name: "write_file" },
	]) assertPermission(run({ cwd: root, conversation_id: CURSOR.id, ...input }), "allow");
	const bridge = { event: "beforeMCPExecution", cwd: root, conversation_id: CURSOR.id, mcp_server_name: "pi-claude-bridge", tool_name: "recall_memory" };
	assertPermission(run({ ...bridge, tool_input: { sessionId: CURSOR.id, harness: "cursor" } }), "allow");
	assertPermission(run({ ...bridge, tool_input: { sessionId: "forged-conversation", harness: "cursor" } }), "deny");
}

// Gated without a lease: writing shell and Write deny, read-only shell passes. Returns the Write denial.
// `who` carries conversation_id; pass {} to omit it.
function assertGated(root, who = { conversation_id: CURSOR.id }) {
	assertPermission(run({ event: "beforeShellExecution", cwd: root, ...who, command: "echo changed > note.txt" }), "deny");
	assertPermission(run({ event: "beforeShellExecution", cwd: root, ...who, command: "ls" }), "allow");
	const write = run({ event: "preToolUse", cwd: root, ...who, tool_name: "Write" });
	assertPermission(write, "deny");
	return write;
}

test("no live Pi: free; bridge identity still enforced", () => {
	const root = bareProject();
	assertUngated(root);
	assertPermission(run({ event: "preToolUse", cwd: root, tool_name: "Write" }), "allow");
});

test("live Pi in Discuss, conversation unpaired: free; pairing is per conversation", () => {
	const root = bareProject();
	const other = { harness: "cursor", id: "other-conversation" };
	addLeasePresence(root, { peer: other, mode: "discuss", buildLease: null });
	addLeasePresence(root, { paired: false, mode: "discuss", piSessionId: "pi-peerless", buildLease: null });
	assertUngated(root);
	assertGated(root, { conversation_id: other.id });
});

test("unpaired conversation is gated by another session's Build or lease", () => {
	const root = bareProject();
	const other = { harness: "cursor", id: "other-conversation" };
	const build = addLeasePresence(root, { paired: false, mode: "build", piSessionId: "pi-writer-build", buildLease: null });
	assert.match(assertGated(root).agent_message, /Project writer held by Pi session pi-write \(Build mode\)/);
	fs.rmSync(build.namespace, { recursive: true, force: true });
	addLeasePresence(root, { peer: other, buildLease: leaseFixture({ id: other.id }) });
	assertGated(root);
	addLeasePresence(root, { peer: other, buildLease: leaseFixture({ id: other.id, grantedAt: Date.now() - 10_000, expiresAt: Date.now() - 1_000 }) });
	assertUngated(root);
});

test("non-strict presence still pairs and gates", () => {
	const root = tempPiProject();
	fs.chmodSync(bridgeClient.bridgePaths(root, "pi-cursor-session").presence, 0o644);
	assertGated(root);
});

test("invalid or missing conversation_id with live Pi is gated", () => {
	const root = bareProject();
	addLeasePresence(root, { paired: false, buildLease: null });
	assertGated(root, {});
	assertGated(root, { conversation_id: "../bad" });
});

test("non-private bridge sessions dir is gated", () => {
	const root = bareProject();
	const { sessions } = bridgeClient.bridgePathsRoot(root);
	fs.mkdirSync(sessions, { recursive: true, mode: 0o700 });
	fs.chmodSync(sessions, 0o755);
	assertGated(root);
	fs.chmodSync(sessions, 0o700);
	assertUngated(root);
});

test("edit targets: ungated Pi project is writable; a gated cwd still blocks", () => {
	const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-outside-"));
	const target = bareProject();
	const cwdProject = tempPiProject();
	try {
		const write = (cwd) => run({ event: "preToolUse", cwd, conversation_id: CURSOR.id, tool_name: "Write", tool_input: { path: path.join(target, "note.txt") } });
		assertPermission(write(outside), "allow");
		const denied = write(cwdProject);
		assertPermission(denied, "deny");
		assert.match(denied.user_message, /Write tool is not allowlisted/, "the cwd decision denies");
		assert.doesNotMatch(denied.user_message, /target is in Pi project/);
	} finally {
		for (const dir of [outside, target, cwdProject]) fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("preToolUse allows read tools and shell/MCP passthrough types", () => {
	const root = tempPiProject();
	for (const tool of ["Read", "Grep", "read_file", "list_dir", "shell", "mcp_tool"]) {
		assert.equal(classifyTool({ tool_name: tool }).permission, "allow", tool);
	}
	assertPermission(run({ event: "preToolUse", cwd: root, tool_name: "Read" }), "allow");
});

test("preToolUse denies mutation and unknown tool names", () => {
	const root = tempPiProject();
	for (const tool of ["Write", "Edit", "MultiEdit", "Delete", "delete_file", "apply_patch", "NotebookEdit", "unknown_tool"]) {
		const classified = classifyTool({ tool_name: tool });
		assert.equal(classified.permission, "deny", tool);
		assert.match(classified.reason, new RegExp(tool), tool);
	}
	const result = run({ event: "preToolUse", cwd: root, tool_name: "apply_patch" });
	assertPermission(result, "deny");
	assert.match(result.user_message, /apply_patch/);
});

test("afterFileEdit no longer writes or reverts", () => {
	const root = tempPiProject();
	const file = path.join(root, "note.txt");
	fs.writeFileSync(file, "changed\n", "utf8");
	const result = run({ event: "afterFileEdit", cwd: root, filePath: file, beforeContent: "original\n" });
	assertPermission(result, "deny");
	assert.equal("reverted" in result, false);
	assert.equal(fs.readFileSync(file, "utf8"), "changed\n");
});

test("malformed hook input fails closed", () => {
	const result = run({}, "{");
	assertPermission(result, "deny");
	assert.match(result.user_message, /failed closed/);
});

test("home .pi does not mark a project", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-home-"));
	const previousHome = process.env.HOME;
	try {
		fs.mkdirSync(path.join(home, ".pi"), { recursive: true });
		const workspace = path.join(home, "od-ws");
		fs.mkdirSync(workspace);
		process.env.HOME = home;
		const env = { ...process.env, HOME: home };
		assert.equal(findPiProjectRoot(workspace), null);
		assertPermission(run({ event: "preToolUse", cwd: workspace, tool_name: "Read" }, undefined, env), "allow");
		assertPermission(run({ event: "preToolUse", cwd: workspace, tool_name: "Write" }, undefined, env), "allow");

		const project = path.join(home, "proj");
		fs.mkdirSync(path.join(project, ".pi"), { recursive: true });
		addLeasePresence(project, { buildLease: null });
		assert.equal(findPiProjectRoot(project), project);
		assertPermission(run({ event: "preToolUse", cwd: project, tool_name: "Write" }, undefined, env), "deny");
	} finally {
		if (previousHome === undefined) delete process.env.HOME;
		else process.env.HOME = previousHome;
		fs.rmSync(home, { recursive: true, force: true });
	}
});

test("edit target in a foreign Pi project is denied without its lease", () => {
	const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-outside-"));
	const target = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-target-"));
	fs.mkdirSync(path.join(target, ".pi"), { recursive: true });
	addLeasePresence(target, { buildLease: null });
	try {
		const denied = run({ event: "preToolUse", cwd: outside, conversation_id: CURSOR.id, tool_name: "Edit", tool_input: { path: path.join(target, "note.txt") } });
		assertPermission(denied, "deny");
		assert.ok(denied.user_message.includes(`target is in Pi project ${fs.realpathSync(target)}`), denied.user_message);
		assert.match(denied.user_message, /\/build-lease approve/);

		const relative = run({ event: "preToolUse", cwd: outside, conversation_id: CURSOR.id, tool_name: "Write", tool_input: { path: path.relative(outside, path.join(target, "note.txt")) } });
		assertPermission(relative, "deny");

		fs.symlinkSync(target, path.join(outside, "link"));
		const symlinked = run({ event: "preToolUse", cwd: outside, conversation_id: CURSOR.id, tool_name: "Write", tool_input: { file_path: path.join(outside, "link", "note.txt") } });
		assertPermission(symlinked, "deny");

		assertPermission(run({ event: "preToolUse", cwd: outside, conversation_id: CURSOR.id, tool_name: "Write", tool_input: { path: path.join(outside, "note.txt") } }), "allow");
		assertPermission(run({ event: "preToolUse", cwd: outside, conversation_id: CURSOR.id, tool_name: "Read", tool_input: { path: path.join(target, "note.txt") } }), "allow");
	} finally {
		fs.rmSync(outside, { recursive: true, force: true });
		fs.rmSync(target, { recursive: true, force: true });
	}
});

test("target lease allows but a cwd lease does not cross projects", () => {
	const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-outside-"));
	const leasedTarget = tempPiProject();
	addLeasePresence(leasedTarget);
	const other = tempPiProject();
	const cwdProject = tempPiProject();
	addLeasePresence(cwdProject);
	try {
		assertPermission(run({ event: "preToolUse", cwd: outside, conversation_id: CURSOR.id, tool_name: "Write", tool_input: { path: path.join(leasedTarget, "note.txt") } }), "allow");
		const denied = run({ event: "preToolUse", cwd: cwdProject, conversation_id: CURSOR.id, tool_name: "Write", tool_input: { path: path.join(other, "note.txt") } });
		assertPermission(denied, "deny");
		assert.match(denied.user_message, /target is in Pi project/);
	} finally {
		for (const dir of [outside, leasedTarget, other, cwdProject]) fs.rmSync(dir, { recursive: true, force: true });
	}
});

// cursor-agent 2026.11.13 sends cwd "" (shell, preToolUse) or no cwd (MCP), names the
// workspace only in workspace_roots, and runs user-level hooks from ~/.cursor. Replay
// that shape with the hook started outside any Pi project.
function cursorCliShape(roots, fields) {
	const spawnCwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-dotcursor-"));
	try {
		return run({ conversation_id: CURSOR.id, workspace_roots: roots, ...fields }, undefined, process.env, spawnCwd);
	} finally {
		fs.rmSync(spawnCwd, { recursive: true, force: true });
	}
}

const shellCall = (command) => ({ hook_event_name: "beforeShellExecution", cwd: "", command, sandbox: false });
const preToolCall = (tool_name, tool_input) => ({ hook_event_name: "preToolUse", cwd: "", tool_name, tool_input });
const preMcpCall = (tool) => ({ hook_event_name: "preToolUse", tool_name: `MCP:${tool}`, tool_input: { sessionId: CURSOR.id, harness: "cursor" } });
const bridgeCall = (sessionId) => ({
	hook_event_name: "beforeMCPExecution",
	command: "node pi-bridge-mcp.js",
	mcp_server_name: "pi-claude-bridge",
	tool_name: "recall_memory",
	tool_input: JSON.stringify({ query: "test", sessionId, harness: "cursor" }),
});

test("cursor-agent 2026.11.13 shape: Pi project without lease stays read-only", () => {
	const root = tempPiProject();
	try {
		assertPermission(cursorCliShape([root], shellCall("touch /tmp/pi-hook-probe-shell")), "deny");
		assertPermission(cursorCliShape([root], shellCall("ls")), "allow");
		assertPermission(cursorCliShape([root], preToolCall("Shell", { command: "ls" })), "allow");
		assertPermission(cursorCliShape([root], preToolCall("Read", { path: path.join(root, "a.txt") })), "allow");
		for (const tool of ["Write", "Edit"]) {
			assertPermission(cursorCliShape([root], preToolCall(tool, { path: path.join(root, "a.txt"), content: "x" })), "deny");
			assertPermission(cursorCliShape([root], preToolCall(tool, { path: "/tmp/pi-hook-probe-edit.txt", content: "x" })), "deny");
		}
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("cursor-agent 2026.11.13 shape: bridge identity and MCP passthrough", () => {
	const root = tempPiProject();
	try {
		assertPermission(cursorCliShape([root], preMcpCall("recall_memory")), "allow");
		assertPermission(cursorCliShape([root], bridgeCall(CURSOR.id)), "allow");
		const probe = cursorCliShape([root], bridgeCall("unknown"));
		assertPermission(probe, "deny");
		assert.ok(probe.agent_message.includes(`Use sessionId "${CURSOR.id}" and harness "cursor"`), probe.agent_message);
		assertPermission(cursorCliShape([root], { ...bridgeCall(CURSOR.id), mcp_server_name: "filesystem", tool_name: "write_file" }), "deny");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("cursor-agent 2026.11.13 shape: lease holder may write", () => {
	const root = tempPiProject();
	addLeasePresence(root);
	try {
		assertPermission(cursorCliShape([root], shellCall("touch note.txt")), "allow");
		assertPermission(cursorCliShape([root], preToolCall("Write", { path: path.join(root, "note.txt"), content: "x" })), "allow");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("cursor-agent 2026.11.13 shape: non-Pi workspace is unaffected", () => {
	const plain = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-plain-"));
	try {
		assertPermission(cursorCliShape([plain], shellCall("touch note.txt")), "allow");
		assertPermission(cursorCliShape([plain], preToolCall("Write", { path: path.join(plain, "note.txt"), content: "x" })), "allow");
		assertPermission(cursorCliShape([plain], preMcpCall("anything")), "allow");
		assertPermission(cursorCliShape([plain], { ...bridgeCall(CURSOR.id), mcp_server_name: "filesystem", tool_name: "write_file" }), "allow");
	} finally {
		fs.rmSync(plain, { recursive: true, force: true });
	}
});

test("no usable workspace location fails closed", () => {
	for (const [label, roots] of [["missing", undefined], ["empty", []], ["blank", [""]], ["relative", ["proj"]]]) {
		const result = cursorCliShape(roots, preToolCall("Read", { path: "a.txt" }));
		assertPermission(result, "deny");
		assert.match(result.user_message, /workspace_roots/, label);
		assert.match(result.user_message, /\/harness/, label);
	}
	assertPermission(run({ hook_event_name: "preToolUse", tool_name: "Read" }, undefined, process.env, os.tmpdir()), "deny");
});

test("workspace roots: one Pi project wins, several deny", () => {
	const plain = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-plain-"));
	const projectA = tempPiProject();
	const projectB = tempPiProject();
	try {
		assertPermission(cursorCliShape([plain, projectA], preToolCall("Write", { path: path.join(plain, "x.txt"), content: "x" })), "deny");
		assertPermission(cursorCliShape([plain, projectA], shellCall("touch x.txt")), "deny");
		assertPermission(cursorCliShape([plain, path.join(projectA, "sub")], shellCall("ls")), "allow");
		const several = cursorCliShape([projectA, projectB], preToolCall("Read", { path: "a.txt" }));
		assertPermission(several, "deny");
		assert.match(several.user_message, /several Pi projects/);
	} finally {
		for (const dir of [plain, projectA, projectB]) fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("relative edit target is checked against every non-Pi root", () => {
	const plainA = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-plain-"));
	const plainB = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cursor-plain-"));
	fs.mkdirSync(path.join(plainB, "proj", ".pi"), { recursive: true });
	addLeasePresence(path.join(plainB, "proj"), { buildLease: null });
	try {
		const denied = cursorCliShape([plainA, plainB], preToolCall("Write", { path: "proj/note.txt", content: "x" }));
		assertPermission(denied, "deny");
		assert.match(denied.user_message, /target is in Pi project/);
		assertPermission(cursorCliShape([plainA, plainB], preToolCall("Write", { path: "note.txt", content: "x" })), "allow");
	} finally {
		for (const dir of [plainA, plainB]) fs.rmSync(dir, { recursive: true, force: true });
	}
});

if (process.exitCode) process.exit(process.exitCode);
