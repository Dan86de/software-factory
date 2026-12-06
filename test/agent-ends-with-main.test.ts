/**
 * Behaviour 19, "Ending Main ends its agents": Main is the Pi the person talks to. When that Pi
 * ends while the terminal it runs in stays, as when it was started from a shell in a Herdr pane,
 * its agents must end with it.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { agentLabels } from "../extensions/agent/launch.ts";
import { childRunArgs } from "../extensions/herdr/child.ts";
import { type HcCore, startCore } from "./hc-core.ts";
import { startPi } from "./pi-rpc.ts";

let core: HcCore;
/** The terminal Main runs in: a shell that stays after the Pi in it ends. */
let shell: string;

before(() => {
	core = startCore();
	shell = core.hc(["run", "--bg", "--name", "shell", "--", "sleep", "600"]).address;
});

after(() => core?.stop());

test("ending Main's Pi ends the agents it started, even when the terminal it ran in stays", async () => {
	const main = startPi({ ...core.env, HC_TERMINAL_ID: shell });
	// Main is up and follows its agents.
	await main.send({ type: "get_state" });
	const reviewer = core.hc(childRunArgs({ name: "reviewer", cwd: "/", argv: ["sleep", "600"], env: {}, labels: agentLabels("reviewer") }, shell)).address;
	assert.equal(core.hc(["get", reviewer]).state, "live");

	// The person ends Main.
	main.close();

	let state: string | undefined = "live";
	for (const deadline = Date.now() + 10_000; state === "live" && Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 200))) {
		const got = core.hc(["get", reviewer], false);
		state = got?.error ? "gone" : got?.state;
	}
	assert.notEqual(state, "live", `the reviewer ${reviewer} still runs 10s after Main ended`);
});
