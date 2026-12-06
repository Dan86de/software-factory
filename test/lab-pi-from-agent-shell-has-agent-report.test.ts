/**
 * An agent's shell carries the report marker its Pi was started with, so a `factory-lab verify` or
 * `/lab` started from an agent's bash tool passes it on: the lab's core starts every program with
 * the lab's environment, and the lab's own Pi, the user's "Main" in a check, must not get
 * `agent_report` (spec behaviour 20: Main's model has no agent_report tool; only agents have it).
 * The real `pi` with this package runs with the lab's environment, as the lab's panes run it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REPORT_ENV, REPORT_TOOL } from "../extensions/agent/launch.ts";
import { labEnv } from "../extensions/lab/lab.ts";
import { ROOT, startPi } from "./pi-rpc.ts";

test("a lab started from an agent's shell gives the lab's Main Pi no agent_report", async (t) => {
	const profile = mkdtempSync(join(tmpdir(), "sf-lab-profile-"));
	const before = process.env[REPORT_ENV];
	t.after(() => {
		if (before === undefined) delete process.env[REPORT_ENV];
		else process.env[REPORT_ENV] = before;
		rmSync(profile, { recursive: true, force: true });
	});
	// The shell of an agent that /agent started: its Pi's environment, marker included.
	process.env[REPORT_ENV] = "reviewer";
	// The lab's environment, with a throwaway Pi profile in place of the lab's own folder; t2 stands for the lab pane's terminal.
	const env = { ...labEnv("lab-0a1b2c"), PI_CODING_AGENT_DIR: profile, HC_TERMINAL_ID: "t2" };

	const pi = startPi(env, ["-e", join(ROOT, "test", "fixtures", "tools-probe")]);
	try {
		const note = pi.next((record) => record.type === "extension_ui_request" && record.method === "notify");
		await pi.send({ type: "prompt", message: "/tools-probe" });
		const tools = String((await note).message).split(",");
		assert.ok(tools.includes("read"), `tools: ${tools}`);
		assert.equal(tools.includes(REPORT_TOOL), false, `the lab's Main Pi has ${REPORT_TOOL}: ${tools}`);
	} finally {
		pi.close();
	}
});
