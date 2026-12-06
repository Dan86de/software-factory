/**
 * The lab's driver as the built-in `driver` agent: the `hc run` command the lab starts it with, how
 * the lab reads its events, and the real `pi` started that way in a private headless hc core.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BUILT_IN_AGENTS, findAgent } from "../extensions/agent/agents.ts";
import { followEvents } from "../extensions/herdr/api.ts";
import { findExecutable } from "../extensions/herdr/herdr.ts";
import type { RunRecord } from "../extensions/lab/lab.ts";
import { driverRunArgs, driverStop, lastOutput } from "../extensions/lab/verify.ts";
import { startCore } from "./hc-core.ts";
import { ROOT } from "./pi-rpc.ts";

const LAB_TOOLS = "lab_open,lab_type,lab_keys,lab_read,lab_shot,lab_close,lab_check,lab_report";

/** What a run record holds that starting the driver reads. */
const record = (pi: string[], driverExtensions: string[] = [], model = "claude-bridge/claude-sonnet-5-5") =>
	({ id: "lab-a1b2c3", model, thinking: "low", pi, driverExtensions }) as RunRecord;

test("the package ships the lab's driver as the built-in driver agent, with the lab's tools only", () => {
	const driver = findAgent("driver", [BUILT_IN_AGENTS]);
	assert.equal(driver?.tools?.join(","), LAB_TOOLS);
	assert.equal(driver?.model, undefined, "the lab gives the driver its run's model");
	assert.match(driver!.job, /^# You are the lab agent/);
});

test("the lab starts the driver agent through the launcher, as an interactive Pi with no parent and no report tool", () => {
	const pi = ["/opt/node/bin/node", "/opt/pi/dist/cli.js"];
	const job = findAgent("driver", [BUILT_IN_AGENTS])!.job;
	assert.deepEqual(driverRunArgs(record(pi, ["/x/bridge/index.ts"]), "Check these in the lab.", "/lab/driver"), [
		"run",
		"--bg",
		"--json",
		"--name",
		"driver",
		"--cwd",
		"/lab/driver",
		"--no-parent",
		"--no-notify",
		"--label",
		"factory.agent=driver",
		"--",
		...pi,
		"--name",
		"driver",
		"--model",
		"claude-bridge/claude-sonnet-5-5",
		"--thinking",
		"low",
		"--tools",
		LAB_TOOLS,
		"--append-system-prompt",
		job,
		"--no-extensions",
		"-e",
		join(ROOT, "extensions", "lab", "driver.ts"),
		"-e",
		"/x/bridge/index.ts",
		"--no-skills",
		"--no-prompt-templates",
		"--no-themes",
		"--no-context-files",
		"--no-mcp",
		"--no-session",
		"--lab-run",
		"lab-a1b2c3",
		"--",
		"Check these in the lab.",
	]);
});

test("the lab hears the driver stop: its turn ending, blocking, exiting or going, and nothing else", () => {
	const event = (type: string, data: object, terminal = "t2") => ({ jsonrpc: "2.0", method: "event", params: { type, terminal, data, seq: 1 } });
	const snapshot = (terminal: object) => ({ seq: 1, terminals: [{ address: "t2", ...terminal }] });

	assert.equal(driverStop(event("turn", { state: "done", turn: 1 }), "t2"), "it ended its turn");
	assert.equal(driverStop(event("turn", { state: "error", turn: 1 }), "t2"), "its turn ended in an error");
	assert.equal(driverStop(event("status", { status: { app: "pi", state: "blocked", msg: "Allow?" } }), "t2"), "it is blocked (Allow?)");
	assert.equal(driverStop(event("finished", { reason: "exited", exit_code: 1 }), "t2"), "it exited 1");
	assert.equal(driverStop(event("finished", { reason: "killed", signal: "SIGTERM" }), "t2"), "it was ended (SIGTERM)");
	assert.equal(driverStop(event("removed", {}), "t2"), "it is gone from the lab's core");
	// Starting up and working are not stopping: Pi reports idle before its first turn.
	for (const state of ["idle", "working", "done"]) assert.equal(driverStop(event("status", { status: { app: "pi", state } }), "t2"), undefined);
	assert.equal(driverStop(event("turn", { state: "done" }, "t3"), "t2"), undefined, "another terminal's turn");
	assert.equal(driverStop({ jsonrpc: "2.0", method: "heartbeat", params: { seq: 1 } }, "t2"), undefined);

	assert.equal(driverStop(snapshot({ state: "live", turn: 0, status: { state: "idle" } }), "t2"), undefined);
	assert.equal(driverStop(snapshot({ state: "live", turn: 1, status: { state: "working" } }), "t2"), undefined);
	assert.equal(driverStop(snapshot({ state: "live", turn: 1, status: { state: "done" } }), "t2"), "it ended its turn");
	assert.equal(driverStop(snapshot({ state: "finished", reason: "exited", exit_code: 0 }), "t2"), "it exited 0");
	assert.equal(driverStop({ seq: 1, terminals: [] }, "t2"), "it is gone from the lab's core");
});

test("a driver that stops without reporting leaves what it printed last, without Pi's editor and footer", () => {
	const rule = "─".repeat(40);
	const screen = [
		" Check this in the lab, in order.",
		"",
		" Error: There's an issue with the selected model (no-such-model).",
		`── ⠋ Working ${rule}`,
		"",
		rule,
		"~/.lab/lab-a1f3a4/driver • driver",
		"0.2%/1.0M (auto)      no-such-model • medium",
		"[hc] incomplete: older output may be missing",
	].join("\n");
	assert.equal(lastOutput(screen), "Check this in the lab, in order.\n Error: There's an issue with the selected model (no-such-model).");
	assert.equal(lastOutput(screen, 20), "model (no-such-model).".slice(-20));
	assert.equal(lastOutput("plain output\n\n"), "plain output");
	assert.equal(lastOutput(""), "");
});

test("the driver runs as an interactive Pi in a terminal of a private core, with no parent, no pane and the lab's tools", async (t) => {
	const pi = findExecutable("pi");
	assert.ok(pi, "pi is not on PATH");
	const profile = mkdtempSync(join(tmpdir(), "driver-profile-"));
	const cwd = mkdtempSync(join(tmpdir(), "driver-cwd-"));
	const core = startCore({ PI_CODING_AGENT_DIR: profile });
	t.after(() => {
		core.stop();
		rmSync(profile, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	});

	// No task, so no model is called, and no model, which an empty profile would not know.
	const { address } = core.hc(driverRunArgs(record([pi], [], ""), "", cwd));
	const started = await new Promise<any>((resolve, reject) => {
		const timer = setTimeout(() => {
			following.stop();
			reject(new Error(`pi never reported its state: ${core.hc(["read", address]).text}`));
		}, 30_000);
		const following = followEvents(
			["--terminal", address],
			(line) => {
				const status = line?.params?.type === "status" ? line.params.data?.status : line?.terminals?.[0]?.status;
				if (status?.app !== "pi") return;
				clearTimeout(timer);
				following.stop();
				resolve(status);
			},
			(why) => reject(new Error(why)),
			core.env,
		);
	});
	assert.equal(started.state, "idle");

	const driver = core.hc(["get", address]);
	assert.equal(driver.state, "live");
	assert.equal(driver.parent, null);
	assert.deepEqual(driver.labels, { "factory.agent": "driver" });
	assert.equal(driver.argv[0], pi, "the driver runs by the Pi's full path");
	assert.equal(driver.argv.includes("-p") || driver.argv.includes("--print"), false, "the driver is not pi -p");
	assert.equal(driver.argv[driver.argv.indexOf("--tools") + 1], LAB_TOOLS);
	// Pi loaded the lab's tools, and no other extension.
	let screen = "";
	for (const deadline = Date.now() + 10_000; !/\[Extensions\]\n\s+driver\.ts\n\s*\n/.test(screen); await new Promise((resolve) => setTimeout(resolve, 200))) {
		if (Date.now() > deadline) assert.fail(`the driver's Pi did not list driver.ts as its only extension:\n${screen}`);
		screen = core.hc(["read", address]).text;
	}

	core.hc(["kill", address]);
	core.hc(["rm", address]);
	assert.equal(core.hc(["get", address], false)?.error?.kind, "not_found");
});
