/**
 * `/agent` in a private headless hc core: the real `pi` with this package runs in a terminal of that
 * core, as Main does in Herdr, sends a task to a real child terminal and stops one.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { BUILT_IN_AGENTS } from "../extensions/agent/agents.ts";
import { agentLabels } from "../extensions/agent/launch.ts";
import { childRunArgs } from "../extensions/herdr/child.ts";
import { type HcCore, startCore } from "./hc-core.ts";
import { type PiRpc, startPi } from "./pi-rpc.ts";

let core: HcCore;
let main: string;
let pi: PiRpc;
/** The Pi's home folder, never the person's: its `~/.agents/agents` holds the user agents below. */
let home: string;

/** Writes the user agent `name` into the test's home, from the built-in reviewer's file with another description. */
function userAgent(name: string, description: string) {
	const reviewer = readFileSync(join(BUILT_IN_AGENTS, "reviewer", "agent.md"), "utf8");
	mkdirSync(join(home, ".agents", "agents", name), { recursive: true });
	writeFileSync(join(home, ".agents", "agents", name, "agent.md"), reviewer.replace(/^name: .*$/m, `name: ${name}`).replace(/^description: .*$/m, `description: ${description}`));
}

before(() => {
	home = mkdtempSync(join(tmpdir(), "agent-core-home-"));
	userAgent("reviewer", "The user's own reviewer.");
	userAgent("helper", "Helps.");
	core = startCore();
	// Main's terminal; the Pi under test says it runs there, so its agents are this terminal's children.
	main = core.hc(["run", "--bg", "--name", "main", "--", "sleep", "600"]).address;
	pi = startPi({ ...core.env, HOME: home, HC_TERMINAL_ID: main });
});

after(() => {
	pi?.close();
	core?.stop();
	rmSync(home, { recursive: true, force: true });
});

/** A child of Main started as /agent starts one, running `program` (`sleep`) in place of Pi. */
function startAgent(name: string, program = ["sleep", "600"]): { address: string; pid: number } {
	const launch = { name, cwd: "/", argv: program, env: {}, labels: agentLabels(name) };
	const { address } = core.hc(childRunArgs(launch, main));
	return { address, pid: core.hc(["get", address]).pid };
}

/** Types `/agent <args>` into the Pi and returns the note it shows. */
async function agent(args: string): Promise<string> {
	const note = pi.next((record) => record.type === "extension_ui_request" && record.method === "notify");
	await pi.send({ type: "prompt", message: `/agent ${args}` });
	return String((await note).message);
}

/** Waits up to five seconds for `check` to hold. */
async function until(check: () => boolean, why: string): Promise<void> {
	for (const deadline = Date.now() + 5_000; !check(); await new Promise((resolve) => setTimeout(resolve, 100))) {
		if (Date.now() > deadline) assert.fail(why);
	}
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

test("/agent <name> <task> while that agent runs types the task into it instead of starting another", async () => {
	// `cat` echoes what it is sent, as a Pi shows a prompt typed into it.
	const reviewer = startAgent("reviewer", ["cat"]);

	assert.equal(await agent("reviewer Now check the tests too."), `reviewer is already running beside this pane as ${reviewer.address}; it got your task.`);
	await until(() => /Now check the tests too\./.test(core.hc(["read", reviewer.address]).text), "the task never showed in the reviewer's terminal");
	assert.equal(await agent("reviewer"), `reviewer is already running beside this pane as ${reviewer.address}; give it a task with /agent reviewer <task>.`);
	assert.equal(await agent("stop reviewer"), "reviewer stopped.");
});

test("a one-off agent is reached by the name typed to start it or in lower case, and stopped by either", async () => {
	const notes = startAgent("notes", ["cat"]);

	assert.equal(await agent("Notes And the TODOs."), `notes is already running beside this pane as ${notes.address}; it got your task.`);
	await until(() => /And the TODOs\./.test(core.hc(["read", notes.address]).text), "the task never showed in the one-off agent's terminal");
	assert.equal(await agent("notes And the FIXMEs."), `notes is already running beside this pane as ${notes.address}; it got your task.`);
	await until(() => /And the FIXMEs\./.test(core.hc(["read", notes.address]).text), "the lower-case task never showed in the one-off agent's terminal");
	assert.equal(await agent("stop Notes"), "notes stopped.");
	assert.equal(alive(notes.pid), false, "the one-off agent's program still runs");
});

test("--work is refused for a running agent and for /agent stop, and a one-off needs a job", async () => {
	const reviewer = startAgent("reviewer", ["cat"]);

	assert.equal(
		await agent("--work reviewer Fix it."),
		`reviewer is already running beside this pane as ${reviewer.address}, and its tools are set when it starts: /agent stop reviewer first, then /agent --work reviewer <task>.`,
	);
	assert.doesNotMatch(core.hc(["read", reviewer.address]).text, /Fix it\./);
	assert.equal(await agent("--work stop reviewer"), "--work is for starting an agent: /agent stop <name> takes only the name.");
	assert.equal(await agent("stop reviewer"), "reviewer stopped.");
	assert.equal(await agent("Notes"), "A one-off agent needs a job, e.g. /agent Notes summarise the open TODOs.");
	assert.equal(await agent("Reviewer Look around."), `No one-off agent started: "Reviewer" would take the name of the agent file ${join(home, ".agents", "agents")}/reviewer/agent.md: start that agent with /agent reviewer, or give the one-off another name.`);
	assert.match(await agent("notes Look around."), /^There is no agent called notes; a one-off agent's name starts with a capital letter\./);
});

test("/agent alone lists the user's agents with their descriptions, a user agent replacing the built-in of its name; picking none does nothing, and picking a running one sends it no task", async () => {
	const reviewer = startAgent("reviewer", ["cat"]);

	// The prompt is answered only once the picker closes, so it is not awaited before the picker shows.
	let prompted: Promise<unknown> = Promise.resolve();
	const ask = () => {
		const request = pi.next((record) => record.type === "extension_ui_request" && record.method === "select");
		prompted = pi.send({ type: "prompt", message: "/agent" });
		return request;
	};

	// Picking nothing starts nothing: the next note is the one for the next command.
	const cancelled = await ask();
	assert.equal(cancelled.title, "Start an agent");
	assert.deepEqual(
		(cancelled.options as string[]).filter((option) => /^(helper|reviewer) - /.test(option)),
		["helper - Helps.", "reviewer - The user's own reviewer."],
	);
	const afterCancel = pi.next((record) => record.type === "extension_ui_request" && record.method === "notify");
	pi.answer({ type: "extension_ui_response", id: cancelled.id, cancelled: true });
	await prompted;
	await pi.send({ type: "prompt", message: "/agent stop" });
	assert.equal(String((await afterCancel).message), "Usage: /agent stop <name>, e.g. /agent stop reviewer");

	// The reviewer runs, so picking it reaches the running one, with no task to send.
	const picked = await ask();
	const note = pi.next((record) => record.type === "extension_ui_request" && record.method === "notify");
	pi.answer({ type: "extension_ui_response", id: picked.id, value: "reviewer - The user's own reviewer." });
	await prompted;
	assert.equal(String((await note).message), `reviewer is already running beside this pane as ${reviewer.address}; give it a task with /agent reviewer <task>.`);
	assert.equal(core.hc(["read", reviewer.address]).text.trim(), "");
	assert.equal(await agent("stop reviewer"), "reviewer stopped.");
});
