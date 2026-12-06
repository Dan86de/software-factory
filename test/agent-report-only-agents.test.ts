/**
 * Behaviour 20, "only agents have agent_report": a Pi that an agent's own shell starts, such as
 * the lab's Pi when the agent runs `factory-lab verify`, or a `pi` it runs with its bash tool, is
 * not an agent the launcher started, so its model must not get `agent_report`.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { BUILT_IN_AGENTS, findAgent } from "../extensions/agent/agents.ts";
import { launchCommand, REPORT_TOOL } from "../extensions/agent/launch.ts";
import { piEnv, withoutHerdr } from "../extensions/herdr/herdr.ts";
import { ROOT, startPi } from "./pi-rpc.ts";

const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

test("a Pi started from an agent's shell has no agent_report", async () => {
	const reviewer = findAgent("reviewer", [BUILT_IN_AGENTS])!;
	// The agent's Pi, with the environment the launcher gives it, reaching no Herdr core.
	const { env } = launchCommand(reviewer, undefined, ["pi"], piEnv());
	const agent = startPi({ ...withoutHerdr(), ...env });
	try {
		// The agent's shell starts another Pi, which shows the tools its model has.
		const probe = join(ROOT, "test", "fixtures", "tools-probe");
		const nested = `printf '%s\\n' '{"type":"prompt","message":"/tools-probe"}' | pi --mode rpc --no-extensions --no-session -e ${shellQuote(ROOT)} -e ${shellQuote(probe)}`;
		const result = await agent.send<{ output: string; exitCode?: number }>({ type: "bash", command: nested, excludeFromContext: true });
		const note = result.output
			.split("\n")
			.map((line) => {
				try {
					return JSON.parse(line);
				} catch {
					return undefined;
				}
			})
			.find((record) => record?.type === "extension_ui_request" && record.method === "notify");
		assert.ok(note, `the nested Pi showed no tools: ${result.output}`);
		const tools = String(note.message).split(",");
		assert.ok(tools.includes("read"), `tools: ${tools}`);
		assert.equal(tools.includes(REPORT_TOOL), false, `a Pi the launcher did not start has ${REPORT_TOOL}: ${tools}`);
	} finally {
		agent.close();
	}
});
