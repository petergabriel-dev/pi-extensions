#!/usr/bin/env node
/*
 * Claude Code PreToolUse hook for Pi projects.
 * Zero Pi imports. In a cwd with a .pi ancestor, a session is read-only (outside its Build lease)
 * only while it is paired with a live Pi session there or another live session claims the writer;
 * otherwise Claude Code's own permissions apply (ADR-0056). Bridge identity is always enforced.
 */

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const bridgeClient = require("./pi-bridge-mcp.js");

const MUTATION_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const BRIDGE_MCP_PREFIX = "mcp__pi-claude-bridge__";
const READ_PASSTHROUGH_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead", "WebFetch", "WebSearch", "TodoRead", "BashOutput", "TaskOutput"]);
function isDir(p) {
	try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function isHomeDir(dir, homeReal) {
	if (!homeReal) return false;
	try { return fs.realpathSync(dir) === homeReal; } catch { return false; }
}

function findPiProjectRoot(start) {
	let dir = path.resolve(start || process.cwd());
	let homeReal = null;
	try { homeReal = fs.realpathSync(os.homedir()); } catch { /* no home exclusion */ }
	while (true) {
		if (isDir(path.join(dir, ".pi")) && !isHomeDir(dir, homeReal)) return dir;
		const parent = path.dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

function readStdinJson() {
	const raw = fs.readFileSync(0, "utf8");
	return raw.trim() ? JSON.parse(raw) : {};
}

function hookCwd(input) {
	return input.cwd || input.working_directory || process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

function deny(reason) {
	return {
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			permissionDecision: "deny"
		},
		systemMessage: reason
	};
}

function ask(reason) {
	return {
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			permissionDecision: "ask"
		},
		systemMessage: reason
	};
}

function allow(updatedInput) {
	if (!updatedInput) return {};
	return {
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			permissionDecision: "allow",
			updatedInput
		}
	};
}

function isPlainObject(value) {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function bridgeMcpDecision(input) {
	if (!bridgeClient.isSafeId(input.session_id)) {
		return deny("Pi bridge MCP call denied: missing or invalid session_id.");
	}
	const toolInput = input.tool_input || input.toolInput || input.input;
	if (!isPlainObject(toolInput)) {
		return deny("Pi bridge MCP call denied: tool input must be an object.");
	}
	if (toolInput.sessionId !== undefined && toolInput.sessionId !== input.session_id) {
		return deny("Pi bridge MCP call denied: sessionId does not match session_id.");
	}
	if (toolInput.claudeSessionId !== undefined && toolInput.claudeSessionId !== input.session_id) {
		return deny("Pi bridge MCP call denied: claudeSessionId does not match session_id.");
	}
	if (toolInput.harness !== undefined && toolInput.harness !== "claude") {
		return deny("Pi bridge MCP call denied: harness must be claude.");
	}
	const { claudeSessionId, ...rest } = toolInput;
	return allow({ ...rest, sessionId: input.session_id, harness: "claude" });
}

function shellQuote(value) {
	return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

function detectSandboxExec() {
	// Test-only env override: set PI_READONLY_HOOK_DISABLE_SANDBOX_EXEC=1 to force fail-closed path.
	if (process.env.PI_READONLY_HOOK_DISABLE_SANDBOX_EXEC === "1") return false;
	return process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec");
}

function realPathIfExists(p) {
	const resolved = path.resolve(p);
	try { return fs.realpathSync(resolved); } catch { return resolved; }
}

function seatbeltProfile(projectRoot, scratchDir) {
	const root = realPathIfExists(projectRoot);
	const home = realPathIfExists(process.env.HOME || projectRoot);
	const scratch = realPathIfExists(scratchDir);
	return [
		"(version 1)",
		"(allow default)",
		"(deny network*)",
		"(deny appleevent-send)",
		// Signals only within this sandbox: a read-only command must not kill Pi (or any outside process)
		// to drop its pairing. `(target others)` does not block outside processes; same-sandbox does.
		"(deny signal)",
		"(allow signal (target same-sandbox))",
		"(deny file-write*)",
		`(allow file-write* (literal ${JSON.stringify(scratch)}))`,
		`(allow file-write* (subpath ${JSON.stringify(scratch)}))`,
		"(allow file-write* (literal \"/dev/null\"))",
		`;; repo read-only: ${root}`,
		`;; home read-only: ${home}`
	].join("\n");
}

function wrapBashForSandbox(command, projectRoot) {
	if (!detectSandboxExec()) return null;
	const scratchDir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "pi-cc-readonly-"));
	const root = realPathIfExists(projectRoot);
	const scratch = realPathIfExists(scratchDir);
	const profile = seatbeltProfile(root, scratch);
	const inner = `cd ${shellQuote(root)} && ${command}`;
	return [
		"/usr/bin/sandbox-exec",
		"-p",
		shellQuote(profile),
		"/usr/bin/env",
		`TMPDIR=${shellQuote(scratch)}`,
		"PYTHONDONTWRITEBYTECODE=1",
		"/bin/bash",
		"-lc",
		shellQuote(inner)
	].join(" ");
}

function bashCommand(input) {
	const toolInput = input.tool_input || input.toolInput || input.input || {};
	return String(toolInput.command || "").trim();
}

function leaseHint(projectRoot) {
	return `Request a Build lease with /pi-build in ${projectRoot}, then approve it in Pi with /build-lease approve.`;
}

// Another session's writer claim wins over the generic next step: a lease request
// or /mode build would be refused until that claim is released.
function nextStep(projectRoot, sessionId, fallback) {
	return bridgeClient.writerConflictHint(projectRoot, bridgeClient.isSafeId(sessionId) ? { harness: "claude", id: sessionId } : null) ?? fallback;
}

const EDIT_TARGET_FIELDS = { Edit: "file_path", MultiEdit: "file_path", Write: "file_path", NotebookEdit: "notebook_path" };

function editTargetDecision(input, toolName, cwdRoot) {
	const field = EDIT_TARGET_FIELDS[toolName];
	if (!field) return null;
	const toolInput = input.tool_input || input.toolInput || input.input;
	const target = isPlainObject(toolInput) ? toolInput[field] : undefined;
	if (typeof target !== "string" || target.trim() === "") {
		// Inside a Pi project, existing lease/deny behavior still decides (no loosening).
		return cwdRoot ? null : deny(`${toolName} is blocked: its ${field} is missing or invalid.`);
	}
	const targetRoot = bridgeClient.targetPiProjectRoot(target, hookCwd(input));
	if (!targetRoot) return null;
	if (cwdRoot && bridgeClient.realpathDeepest(cwdRoot) === targetRoot) return null;
	const access = bridgeClient.harnessAccess(targetRoot, { harness: "claude", id: input.session_id });
	if (access === "lease") return {};
	// An ungated target defers to the cwd decision, so a gated session still cannot write through it.
	if (access === "free") return null;
	return deny(`${toolName} is blocked: target is in Pi project ${targetRoot}, and this session has no Build lease there. ${nextStep(targetRoot, input.session_id, leaseHint(targetRoot))}`);
}

function main() {
	let input;
	try {
		input = readStdinJson();
	} catch (error) {
		console.log(JSON.stringify(deny(`Pi read-only hook failed closed: invalid hook input (${error.message}).`)));
		return;
	}

	const projectRoot = findPiProjectRoot(hookCwd(input));
	const toolName = String(input.tool_name || input.toolName || "");

	const target = editTargetDecision(input, toolName, projectRoot);
	if (target) {
		console.log(JSON.stringify(target));
		return;
	}

	if (!projectRoot) {
		console.log(JSON.stringify(allow()));
		return;
	}

	if (toolName.startsWith(BRIDGE_MCP_PREFIX)) {
		console.log(JSON.stringify(bridgeMcpDecision(input)));
		return;
	}

	// Lease holder, or a session not gated here (not paired with live Pi, no writer claim).
	if (bridgeClient.harnessAccess(projectRoot, { harness: "claude", id: input.session_id }) !== "gated") {
		console.log(JSON.stringify(allow()));
		return;
	}

	if (MUTATION_TOOLS.has(toolName)) {
		console.log(JSON.stringify(deny(`${toolName} is blocked in Pi project ${projectRoot}. ${nextStep(projectRoot, input.session_id, "Switch to Pi /mode build for mutations.")}`)));
		return;
	}

	if (toolName === "Bash") {
		const toolInput = input.tool_input || input.toolInput || input.input || {};
		if (toolInput.dangerouslyDisableSandbox) {
			console.log(JSON.stringify(deny("Bash dangerouslyDisableSandbox is blocked in Pi projects; mutations require Pi /mode build.")));
			return;
		}
		const command = bashCommand(input);
		const wrapped = wrapBashForSandbox(command, projectRoot);
		if (wrapped) {
			// macOS Seatbelt sandbox enforces read-only; no Pi bridge policy round-trip required.
			console.log(JSON.stringify(allow({ ...toolInput, command: wrapped })));
			return;
		}
		// Sandbox unavailable: fail closed. No unsandboxed Bash in Pi projects.
		console.log(JSON.stringify(deny(`Bash is blocked in Pi project ${projectRoot}: macOS Seatbelt sandbox (sandbox-exec) is unavailable on this system. Pi read-only Bash requires sandbox-exec.`)));
		return;
	}

	if (READ_PASSTHROUGH_TOOLS.has(toolName)) {
		console.log(JSON.stringify(allow()));
		return;
	}

	console.log(JSON.stringify(ask(`${toolName || "Unknown tool"} is not an allowlisted read-only tool in Pi project. ${nextStep(projectRoot, input.session_id, "Switch to Pi /mode build for mutations.")}`)));
}

module.exports = { wrapBashForSandbox };

if (require.main === module) {
	try {
		main();
	} catch (error) {
		console.log(JSON.stringify(deny(`Pi read-only hook failed closed: ${error instanceof Error ? error.message : String(error)}.`)));
	}
}
