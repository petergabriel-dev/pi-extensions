import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bridgeClient = require("../claude-bridge-client/pi-bridge-mcp.js");
const readonlyHook = require("../claude-bridge-client/pi-readonly-hook.js");

const BRIDGE_TOOL_PREFIX = "pi-claude-bridge_";
const READ_TOOLS = new Set(["read", "grep", "glob", "list", "ls", "find", "todoread", "webfetch", "websearch", "skill", "question"]);
// Code Mode dispatches nested tools through this hook, so the dispatcher itself must stay callable.
const PASSTHROUGH_TOOLS = new Set(["execute"]);
const MUTATION_TOOLS = new Set([
	"edit",
	"write",
	"opencode_worktree_create",
	"opencode_worktree_remove",
]);
const TARGET_TOOLS = new Set(["edit", "write"]);

function targetLeaseHint(projectRoot) {
	return `Request a Build lease with /pi-build in ${projectRoot}, then approve it in Pi with /build-lease approve.`;
}

function assertEditTargetAllowed(input, toolName, projectRoot, directory, sessionId) {
	const target = input.filePath ?? input.file_path ?? input.path;
	if (typeof target !== "string" || target.trim() === "") {
		// Inside a Pi project, existing lease/deny behavior still decides (no loosening).
		if (projectRoot) return;
		throw new Error(`OpenCode ${toolName} is blocked: its filePath is missing or invalid.`);
	}
	const targetRoot = bridgeClient.targetPiProjectRoot(target, directory);
	if (!targetRoot || targetRoot === projectRoot) return;
	// Leased or ungated targets defer to the cwd decision, so a gated session cannot write through them.
	if (bridgeClient.harnessAccess(targetRoot, { harness: "opencode", id: sessionId }) !== "gated") return;
	throw new Error(`OpenCode ${toolName} is blocked: target is in Pi project ${targetRoot}, and this session has no Build lease there. ${leaseNextStep(targetRoot, sessionId, targetLeaseHint(targetRoot))}`);
}

// Another session's writer claim wins: a lease request would be refused until it
// is released. Otherwise name another holder in this Pi session (never this
// session's own lease), or say how to request one.
function leaseNextStep(projectRoot, sessionId, fallback = `No live Build lease for this session. ${targetLeaseHint(projectRoot)}`) {
	const conflict = bridgeClient.writerConflictHint(projectRoot, bridgeClient.isSafeId(sessionId) ? { harness: "opencode", id: sessionId } : null);
	if (conflict) return conflict;
	const now = Date.now();
	const holder = bridgeClient.listSessions(projectRoot, now)
		.map((session) => session.buildLease)
		.find((lease) => lease && now < lease.expiresAt && !(lease.harness === "opencode" && lease.id === sessionId));
	if (holder) return `Build lease held by ${holder.harness}:${holder.id}; run /build-lease release in Pi to revoke it, then rerun /pi-build here.`;
	return fallback;
}

export default {
	id: "pi-opencode-build-lease",
	setup(ctx) {
		const directory = ctx?.location?.directory;
		if (typeof directory !== "string" || !directory) {
			throw new Error("OpenCode build-lease plugin cannot determine the project directory; reopen the project and retry.");
		}
		const projectRoot = bridgeClient.findPiProjectRoot(directory);
		if (typeof ctx.tool?.hook !== "function") {
			throw new Error("OpenCode build-lease plugin requires tool.hook support; update OpenCode and retry.");
		}

		ctx.tool.hook("execute.before", async (event) => {
			if (!event || typeof event !== "object" || Array.isArray(event)) {
				throw new Error("OpenCode tool hook received invalid input; retry in a valid OpenCode session.");
			}
			const toolName = typeof event.tool === "string" ? event.tool : event.tool?.name;
			if (typeof toolName !== "string" || !toolName) {
				throw new Error("OpenCode tool hook is missing its tool name; retry after updating the plugin.");
			}

			const input = event.input;
			if (toolName.startsWith(BRIDGE_TOOL_PREFIX)) {
				if (!input || typeof input !== "object" || Array.isArray(input)) {
					throw new Error("OpenCode bridge call has invalid arguments; retry after updating the plugin.");
				}
				if (!bridgeClient.isSafeId(event.sessionID)) {
					throw new Error("OpenCode session identity is missing or invalid; restart this OpenCode session and retry.");
				}
				input.sessionId = event.sessionID;
				input.harness = "opencode";
				delete input.claudeSessionId;
			}

			if (TARGET_TOOLS.has(toolName)) {
				assertEditTargetAllowed(input && typeof input === "object" && !Array.isArray(input) ? input : {}, toolName, projectRoot, directory, event.sessionID);
			}

			// Lease holder, or a session not gated here (not paired with live Pi, no writer claim): ADR-0056.
			// Runs after the bridge identity overwrite above, so ungated bridge calls still carry host identity.
			if (projectRoot && bridgeClient.harnessAccess(projectRoot, { harness: "opencode", id: event.sessionID }) !== "gated") return;

			if (toolName.startsWith(BRIDGE_TOOL_PREFIX)) return;

			if (!projectRoot) return;

			if (MUTATION_TOOLS.has(toolName)) {
				throw new Error(`OpenCode ${toolName} is blocked in Pi project ${projectRoot}. ${leaseNextStep(projectRoot, event.sessionID)}`);
			}

			if (toolName === "shell") {
				if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.command !== "string") {
					throw new Error("OpenCode shell input is invalid; no command was run. Retry from the current session.");
				}
				const wrapped = readonlyHook.wrapBashForSandbox(input.command, projectRoot);
				if (!wrapped) {
					throw new Error(`OpenCode shell is blocked in Pi project ${projectRoot}: macOS Seatbelt sandbox is unavailable. ${leaseNextStep(projectRoot, event.sessionID)} Use a supported macOS sandbox to run shell without a lease.`);
				}
				input.command = wrapped;
				return;
			}

			if (READ_TOOLS.has(toolName) || PASSTHROUGH_TOOLS.has(toolName)) return;

			throw new Error(`OpenCode ${toolName} is not an allowlisted read-only tool in Pi project ${projectRoot}. ${leaseNextStep(projectRoot, event.sessionID)}`);
		});
	},
};
