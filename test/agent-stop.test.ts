/**
 * `/agent stop` in a private headless hc core: the real `pi` with this package runs in a terminal of
 * that core, as Main does in Herdr, and stops a real child terminal.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { agentLabels } from "../extensions/agent/launch.ts";
import { childRunArgs } from "../extensions/herdr/child.ts";
import { type HcCore, startCore } from "./hc-core.ts";
import { type PiRpc, startPi } from "./pi-rpc.ts";

let core: HcCore;
let main: string;
let pi: PiRpc;

before(() => {
	core = startCore();
	// Main's terminal; the Pi under test says it runs there, so its agents are this terminal's children.
	main = core.hc(["run", "--bg", "--name", "main", "--", "sleep", "600"]).address;
	pi = startPi({ ...core.env, HC_TERMINAL_ID: main });
});

after(() => {
	pi?.close();
	core?.stop();
});

/** A child of Main started as /agent starts one, running `sleep` in place of Pi. */
function startAgent(name: string): { address: string; pid: number } {
	const launch = { name, cwd: "/", argv: ["sleep", "600"], env: {}, labels: agentLabels(name) };
	const { address } = core.hc(childRunArgs(launch, main));
	return { address, pid: core.hc(["get", address]).pid };
}

/** Types `/agent <args>` into the Pi and returns the note it shows. */
async function agent(args: string): Promise<string> {
	const note = pi.next((record) => record.type === "extension_ui_request" && record.method === "notify");
	await pi.send({ type: "prompt", message: `/agent ${args}` });
	return String((await note).message);
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

test("/agent stop ends the agent's program and removes its terminal, leaving other agents running", async () => {
	const reviewer = startAgent("reviewer");
	const notes = startAgent("notes");
	assert.ok(alive(reviewer.pid));

	assert.equal(await agent("stop reviewer"), "reviewer stopped.");

	assert.equal(alive(reviewer.pid), false, "the reviewer's program still runs");
	const gone = core.hc(["get", reviewer.address], false);
	assert.equal(gone?.error?.kind, "not_found", `the reviewer's terminal is still there: ${JSON.stringify(gone)}`);
	assert.equal(core.hc(["get", notes.address]).state, "live");
	assert.equal(core.hc(["get", main]).state, "live");
	core.hc(["kill", notes.address]);
	core.hc(["rm", notes.address]);
});

test("/agent stop also removes an agent that already exited, so its name is free", async () => {
	const reviewer = startAgent("reviewer");
	core.hc(["kill", reviewer.address]);
	assert.equal(core.hc(["get", reviewer.address]).state, "finished");

	assert.equal(await agent("stop reviewer"), "reviewer stopped.");

	assert.equal(core.hc(["get", reviewer.address], false)?.error?.kind, "not_found");
});

test("/agent stop ends no terminal that is not an agent of this Pi, even one called by that name", async () => {
	const elsewhere = core.hc(["run", "--bg", "--name", "reviewer", "--", "sleep", "600"]).address;
	const helper = core.hc(["run", "--bg", "--name", "notes", "--parent", main, "--", "sleep", "600"]).address;

	assert.equal(await agent("stop reviewer"), "There is no agent called reviewer beside this pane.");
	assert.equal(await agent("stop notes"), "There is no agent called notes beside this pane.");

	assert.equal(core.hc(["get", elsewhere]).state, "live", "a terminal that is not Main's child was ended");
	assert.equal(core.hc(["get", helper]).state, "live", "a child of Main that /agent did not start was ended");
	for (const terminal of [elsewhere, helper]) {
		core.hc(["kill", terminal]);
		core.hc(["rm", terminal]);
	}
});

test("/agent stop without one name shows how to use it", async () => {
	assert.equal(await agent("stop"), "Usage: /agent stop <name>, e.g. /agent stop reviewer");
	assert.equal(await agent("stop reviewer notes"), "Usage: /agent stop <name>, e.g. /agent stop reviewer");
});
