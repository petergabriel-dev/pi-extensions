#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const bridgeClient = require("../claude-bridge-client/pi-bridge-mcp.js");
const readonlyHook = require("../claude-bridge-client/pi-readonly-hook.js");

const OPENCODE = { harness: "opencode", id: "opencode-session-1" };
const pluginUrl = pathToFileURL(path.join(__dirname, "pi-opencode-plugin.js")).href;
let plugin;

// A Pi project defaults to a live Pi session paired with OPENCODE and no lease: the gated read-only path.
function makeProject({ pi = true, paired = true, lease = false, leaseIdentity = OPENCODE, leaseExpiry = "future" } = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-opencode-plugin-"));
	if (pi) {
		fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
		if (lease || paired) {
			const paths = bridgeClient.bridgePaths(root, "pi-opencode-session");
			const dirs = [path.join(root, ".pi", "memory"), paths.root, paths.sessions, paths.namespace, paths.requests, paths.responses, paths.processed];
			for (const dir of dirs) {
				fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
				fs.chmodSync(dir, 0o700);
			}
			const now = new Date().toISOString();
			const grantedAt = leaseExpiry === "expired" ? Date.now() - 10_000 : Date.now();
			const expiresAt = leaseExpiry === "expired" ? Date.now() - 1_000 : grantedAt + 4 * 60 * 60 * 1000;
			fs.writeFileSync(paths.presence, JSON.stringify({
				schemaVersion: 2,
				piSessionId: "pi-opencode-session",
				name: "OpenCode plugin test",
				mode: "plan",
				pid: process.pid,
				startedAt: now,
				heartbeatAt: now,
				peers: [{ ...(lease ? leaseIdentity : OPENCODE), pendingCount: 0, inboundPendingCount: 0 }],
				...(lease ? { buildLease: { ...leaseIdentity, planId: "plan-1", grantedAt, ...(leaseExpiry === "missing" ? {} : { expiresAt }) } } : {}),
			}), { mode: 0o600 });
			fs.chmodSync(paths.presence, 0o600);
		}
	}
	return root;
}

function setup(root) {
	let hookName;
	let handler;
	plugin.setup({
		location: { directory: root },
		tool: {
			hook(name, callback) {
				hookName = name;
				handler = callback;
			},
		},
	});
	return { hookName, handler };
}

async function withProject(options, fn) {
	const root = makeProject(options);
	try { await fn(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

async function test(name, fn) {
	try {
		await fn();
		console.log(`PASS ${name}`);
	} catch (error) {
		console.error(`FAIL ${name}: ${error.stack || error.message}`);
		process.exitCode = 1;
	}
}

async function main() {
	plugin = (await import(pluginUrl)).default;
	assert.equal(plugin.id, "pi-opencode-build-lease");

	await test("non-Pi project registers the target-check hook only", async () => {
		await withProject({ pi: false }, async (root) => {
			let registrations = 0;
			let handler;
			plugin.setup({ location: { directory: root }, tool: { hook(name, callback) { registrations++; handler = callback; } } });
			assert.equal(registrations, 1);
			await handler({ tool: "read", sessionID: OPENCODE.id, input: {} });
			await handler({ tool: "shell", sessionID: OPENCODE.id, input: { command: "echo hi" } });
		});
	});

	await test("bridge identity comes from OpenCode sessionID", async () => {
		await withProject({}, async (root) => {
			const { hookName, handler } = setup(root);
			assert.equal(hookName, "execute.before");
			const input = { sessionId: "model-forged", claudeSessionId: "model-alias", harness: "claude", cwd: root };
			await handler({ tool: "pi-claude-bridge_list_sessions", sessionID: OPENCODE.id, input });
			assert.deepEqual(input, { sessionId: OPENCODE.id, harness: "opencode", cwd: root });
		});
	});

	await test("invalid host identity blocks bridge call", async () => {
		await withProject({}, async (root) => {
			const { handler } = setup(root);
			await assert.rejects(
				handler({ tool: "pi-claude-bridge_list_sessions", sessionID: "../invalid", input: {} }),
				/session identity is missing or invalid/,
			);
		});
	});

	await test("live lease holder bypasses mutation guard", async () => {
		await withProject({ lease: true }, async (root) => {
			const { handler } = setup(root);
			await handler({ tool: "edit", sessionID: OPENCODE.id, input: { filePath: "note.txt" } });
			await handler({ tool: "apply_patch", sessionID: OPENCODE.id, input: {} });
			await handler({ tool: "mcp__github__merge_pull_request", sessionID: OPENCODE.id, input: {} });
		});
	});

	await test("lease holder shell command remains unsandboxed", async () => {
		const original = readonlyHook.wrapBashForSandbox;
		readonlyHook.wrapBashForSandbox = () => { throw new Error("holder shell must not be sandboxed"); };
		try {
			await withProject({ lease: true }, async (root) => {
				const { handler } = setup(root);
				const input = { command: "echo build write" };
				await handler({ tool: "shell", sessionID: OPENCODE.id, input });
				assert.equal(input.command, "echo build write");
			});
		} finally {
			readonlyHook.wrapBashForSandbox = original;
		}
	});

	await test("non-holder mutators throw, Code Mode dispatcher stays available", async () => {
		await withProject({}, async (root) => {
			const { handler } = setup(root);
			for (const tool of ["edit", "write", "opencode_worktree_create", "opencode_worktree_remove"]) {
				await assert.rejects(
					handler({ tool, sessionID: OPENCODE.id, input: {} }),
					/No live Build lease.*\/pi-build/,
				);
			}
			await handler({ tool: "execute", sessionID: OPENCODE.id, input: { code: "return 1" } });
		});
	});

	await test("expired lease does not bypass mutation guard", async () => {
		await withProject({ lease: true, leaseExpiry: "expired" }, async (root) => {
			const { handler } = setup(root);
			await assert.rejects(
				handler({ tool: "edit", sessionID: OPENCODE.id, input: {} }),
				/No live Build lease.*\/pi-build/,
			);
		});
	});

	await test("lease without expiresAt does not bypass mutation guard", async () => {
		await withProject({ lease: true, leaseExpiry: "missing" }, async (root) => {
			const { handler } = setup(root);
			await assert.rejects(
				handler({ tool: "edit", sessionID: OPENCODE.id, input: {} }),
				/No live Build lease.*\/pi-build/,
			);
		});
	});

	await test("non-holder read tools and bridge tools pass", async () => {
		await withProject({}, async (root) => {
			const { handler } = setup(root);
			for (const tool of ["read", "grep", "glob", "list", "todoread", "webfetch"]) {
				await handler({ tool, sessionID: OPENCODE.id, input: {} });
			}
			await handler({ tool: "pi-claude-bridge_recall_memory", sessionID: OPENCODE.id, input: {} });
		});
	});

	await test("patch, unknown, and foreign MCP tools throw with the tool name", async () => {
		await withProject({}, async (root) => {
			const { handler } = setup(root);
			for (const tool of ["apply_patch", "patch", "unknown_tool", "filesystem_write_file", "github_merge_pull_request", "mcp__github__merge_pull_request"]) {
				await assert.rejects(
					handler({ tool, sessionID: OPENCODE.id, input: {} }),
					new RegExp(`${tool} is not an allowlisted read-only tool`),
				);
			}
		});
	});

	await test("same-session lease holder hint points at Pi, not the holder", async () => {
		// This test writes its own shared presence; a default paired one would double-pair OPENCODE.
		await withProject({ paired: false }, async (root) => {
			const paths = bridgeClient.bridgePaths(root, "pi-shared-session");
			for (const dir of [path.join(root, ".pi", "memory"), paths.root, paths.sessions, paths.namespace, paths.requests, paths.responses, paths.processed]) {
				fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
				fs.chmodSync(dir, 0o700);
			}
			const now = new Date().toISOString();
			const claude = { harness: "claude", id: "claude-holder" };
			fs.writeFileSync(paths.presence, JSON.stringify({
				schemaVersion: 2, piSessionId: "pi-shared-session", name: "shared", mode: "plan", pid: process.pid, startedAt: now, heartbeatAt: now,
				peers: [{ ...OPENCODE, pendingCount: 0, inboundPendingCount: 0 }, { ...claude, pendingCount: 0, inboundPendingCount: 0 }],
				buildLease: { ...claude, planId: "plan-1", grantedAt: Date.now(), expiresAt: Date.now() + 60_000 },
			}), { mode: 0o600 });
			fs.chmodSync(paths.presence, 0o600);
			const { handler } = setup(root);
			await assert.rejects(
				handler({ tool: "edit", sessionID: OPENCODE.id, input: {} }),
				/Build lease held by claude:claude-holder; run \/build-lease release in Pi to revoke it, then rerun \/pi-build here\./,
			);
		});
	});

	await test("foreign lease holder is named in mutation refusal", async () => {
		await withProject({ lease: true, leaseIdentity: { harness: "claude", id: "claude-holder" } }, async (root) => {
			const { handler } = setup(root);
			await assert.rejects(
				handler({ tool: "edit", sessionID: OPENCODE.id, input: {} }),
				/Project writer held by Pi session .*\(lease claude:claude-holder\);.*\/build-lease release/,
			);
		});
	});

	await test("holder blocked by another session's Build is told to release it there", async () => {
		await withProject({ lease: true }, async (root) => {
			const other = bridgeClient.bridgePaths(root, "pi-other-build");
			for (const dir of [other.namespace, other.requests, other.responses, other.processed]) {
				fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
				fs.chmodSync(dir, 0o700);
			}
			const now = new Date().toISOString();
			fs.writeFileSync(other.presence, JSON.stringify({ schemaVersion: 2, piSessionId: "pi-other-build", name: "other", mode: "build", pid: process.pid, startedAt: now, heartbeatAt: now, peers: [] }), { mode: 0o600 });
			fs.chmodSync(other.presence, 0o600);
			const { handler } = setup(root);
			await assert.rejects(
				handler({ tool: "edit", sessionID: OPENCODE.id, input: {} }),
				/Project writer held by Pi session pi-other \(Build mode\); release it in that Pi session with \/build-lease release or by leaving Build\./,
			);
		});
	});

	await test("non-holder shell command is sandbox-wrapped", async () => {
		const original = readonlyHook.wrapBashForSandbox;
		let wrappedInput;
		readonlyHook.wrapBashForSandbox = (command, projectRoot) => {
			wrappedInput = { command, projectRoot };
			return `sandboxed:${command}`;
		};
		try {
			await withProject({}, async (root) => {
				const { handler } = setup(root);
				const input = { command: "echo read-only", timeout: 1000 };
				await handler({ tool: "shell", sessionID: OPENCODE.id, input });
				assert.deepEqual(wrappedInput, { command: "echo read-only", projectRoot: fs.realpathSync(root) });
				assert.equal(input.command, "sandboxed:echo read-only");
				assert.equal(input.timeout, 1000);
			});
		} finally {
			readonlyHook.wrapBashForSandbox = original;
		}
	});

	await test("unavailable shell sandbox throws", async () => {
		const original = readonlyHook.wrapBashForSandbox;
		readonlyHook.wrapBashForSandbox = () => null;
		try {
			await withProject({}, async (root) => {
				const { handler } = setup(root);
				await assert.rejects(
					handler({ tool: "shell", sessionID: OPENCODE.id, input: { command: "echo unsafe" } }),
					/Seatbelt sandbox is unavailable/,
				);
			});
		} finally {
			readonlyHook.wrapBashForSandbox = original;
		}
	});

	await test("internal lease error throws", async () => {
		const original = bridgeClient.holdsBuildLease;
		bridgeClient.holdsBuildLease = () => { throw new Error("lease probe failed"); };
		try {
			await withProject({}, async (root) => {
				const { handler } = setup(root);
				await assert.rejects(
					handler({ tool: "edit", sessionID: OPENCODE.id, input: {} }),
					/lease probe failed/,
				);
			});
		} finally {
			bridgeClient.holdsBuildLease = original;
		}
	});

	await test("home .pi does not mark a project", async () => {
		const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-opencode-home-"));
		const previousHome = process.env.HOME;
		try {
			fs.mkdirSync(path.join(home, ".pi"), { recursive: true });
			const workspace = path.join(home, "od-ws");
			fs.mkdirSync(workspace);
			process.env.HOME = home;
			assert.equal(bridgeClient.findPiProjectRoot(workspace), null);
			let registrations = 0;
			let handler;
			plugin.setup({ location: { directory: workspace }, tool: { hook(name, callback) { registrations++; handler = callback; } } });
			assert.equal(registrations, 1, "target check registers the hook outside a Pi project");
			await handler({ tool: "read", sessionID: OPENCODE.id, input: {} });
		} finally {
			if (previousHome === undefined) delete process.env.HOME;
			else process.env.HOME = previousHome;
			fs.rmSync(home, { recursive: true, force: true });
		}
	});

	await test("edit target without that project's lease throws", async () => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pi-opencode-outside-"));
		const target = makeProject({});
		const leased = makeProject({ lease: true, leaseIdentity: OPENCODE });
		try {
			const { handler } = setup(outside);
			await assert.rejects(
				handler({ tool: "edit", sessionID: OPENCODE.id, input: { filePath: path.join(target, "note.txt") } }),
				/target is in Pi project .*no Build lease/,
			);
			await assert.rejects(
				handler({ tool: "write", sessionID: OPENCODE.id, input: { filePath: path.join(target, "note.txt") } }),
				/target is in Pi project/,
			);
			const link = path.join(outside, "link");
			fs.symlinkSync(target, link);
			await assert.rejects(
				handler({ tool: "edit", sessionID: OPENCODE.id, input: { filePath: path.join(link, "note.txt") } }),
				/target is in Pi project/,
			);
			await handler({ tool: "edit", sessionID: OPENCODE.id, input: { filePath: path.relative(outside, path.join(target, "note.txt")) } }).then(
				() => { throw new Error("relative path into a Pi project must throw"); },
				(error) => assert.match(error.message, /target is in Pi project/),
			);
			await handler({ tool: "write", sessionID: OPENCODE.id, input: { filePath: path.join(outside, "note.txt") } });
			await handler({ tool: "read", sessionID: OPENCODE.id, input: { filePath: path.join(target, "note.txt") } });
			await handler({ tool: "shell", sessionID: OPENCODE.id, input: { command: "echo hi" } });
			await handler({ tool: "write", sessionID: OPENCODE.id, input: { filePath: path.join(leased, "note.txt") } });
			await assert.rejects(
				handler({ tool: "write", sessionID: OPENCODE.id, input: {} }),
				/filePath is missing or invalid/,
			);
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
			fs.rmSync(target, { recursive: true, force: true });
			fs.rmSync(leased, { recursive: true, force: true });
		}
	});

	await test("lease for cwd project does not authorize another Pi project", async () => {
		const other = makeProject({});
		try {
			await withProject({ lease: true }, async (root) => {
				const { handler } = setup(root);
				await assert.rejects(
					handler({ tool: "edit", sessionID: OPENCODE.id, input: { filePath: path.join(other, "note.txt") } }),
					/target is in Pi project .*no Build lease/,
				);
			});
		} finally {
			fs.rmSync(other, { recursive: true, force: true });
		}
	});
}

main().catch((error) => {
	console.error(error.stack || error.message);
	process.exitCode = 1;
});
