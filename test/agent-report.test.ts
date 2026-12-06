/**
 * Reports in a private headless hc core: a report document reaches Main through `hc events`, and
 * the real `pi` with this package, running as Main in that core, keeps it as a note. Which Pis have
 * `agent_report` is read from the real `pi` too.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { followReports } from "../extensions/agent/follow.ts";
import { BUILT_IN_AGENTS, findAgent } from "../extensions/agent/agents.ts";
import { agentLabels, launchCommand, REPORT_ENV, REPORT_TOOL } from "../extensions/agent/launch.ts";
import { type Note, reportDoc } from "../extensions/agent/reports.ts";
import { readDoc, writeDoc } from "../extensions/herdr/api.ts";
import { childRunArgs } from "../extensions/herdr/child.ts";
import { type HcCore, startCore } from "./hc-core.ts";
import { ROOT, startPi } from "./pi-rpc.ts";

const WAIT_MS = 10_000;

let core: HcCore;
let main: string;

before(() => {
	core = startCore();
	main = core.hc(["run", "--bg", "--name", "main", "--", "sleep", "600"]).address;
});

after(() => core?.stop());

/** A child of Main started as /agent starts one, running `sleep` in place of Pi. */
function startAgent(name: string): string {
	return core.hc(childRunArgs({ name, cwd: "/", argv: ["sleep", "600"], env: {}, labels: agentLabels(name) }, main)).address;
}

function endAgent(terminal: string) {
	core.hc(["kill", terminal]);
	core.hc(["rm", terminal]);
}

/**
 * Writes `terminal`'s report until `arrived` gives a value; fails after WAIT_MS. Main starts
 * following a moment after it starts, and a report written before that is one it already had, so
 * the report is written again, as a new version, until one gets through.
 */
async function reportUntil<T>(terminal: string, report: object, arrived: () => Promise<T | undefined> | T | undefined): Promise<T> {
	for (const deadline = Date.now() + WAIT_MS; Date.now() < deadline; ) {
		await writeDoc(reportDoc(terminal), report, core.env);
		for (const retry = Date.now() + 1_000; Date.now() < retry; await new Promise((resolve) => setTimeout(resolve, 100))) {
			const value = await arrived();
			if (value !== undefined) return value;
		}
	}
	throw new Error(`the report did not arrive within ${WAIT_MS / 1000}s`);
}

test("an agent's second report replaces its first, as a new version", async () => {
	const doc = reportDoc("t999");
	await writeDoc(doc, { state: "stuck", text: "first" }, core.env);
	const version = await writeDoc(doc, { state: "done", text: "second" }, core.env);
	assert.deepEqual(await readDoc(doc, core.env), { value: { state: "done", text: "second" }, version });
	assert.ok(version >= 2, `version ${version}`);
});

test("a document written as an agent's report arrives through hc events --children-of as one note", async () => {
	const notes: Note[] = [];
	const troubles: string[] = [];
	const following = followReports(main, (note) => notes.push(note), (why) => troubles.push(why), core.env);
	try {
		const reviewer = startAgent("reviewer");
		// A report in the same core from a terminal that is not Main's agent.
		const elsewhere = core.hc(["run", "--bg", "--name", "elsewhere", "--", "sleep", "600"]).address;
		await writeDoc(reportDoc(elsewhere), { state: "done", text: "Not Main's agent." }, core.env);

		await reportUntil(reviewer, { state: "done", text: "No findings." }, () => notes[0]);
		await writeDoc(reportDoc(elsewhere), { state: "done", text: "Not Main's agent, again." }, core.env);
		await new Promise((resolve) => setTimeout(resolve, 300));
		for (const note of notes) assert.deepEqual(note, { agent: "reviewer", terminal: reviewer, state: "done", text: "No findings." });
		assert.deepEqual(troubles, []);
		endAgent(reviewer);
		endAgent(elsewhere);
	} finally {
		following.stop();
	}
});

test("Main's Pi keeps an agent's report as a note entry in its conversation", async () => {
	const pi = startPi({ ...core.env, HC_TERMINAL_ID: main });
	try {
		const reviewer = startAgent("reviewer");
		const entry = await reportUntil(reviewer, { state: "stuck", text: "Which branch?" }, async () => {
			const { entries } = await pi.send<{ entries: any[] }>({ type: "get_entries" });
			return entries.find((e) => e.type === "custom" && e.customType === "agent-report");
		});
		assert.deepEqual(entry.data, { agent: "reviewer", terminal: reviewer, state: "stuck", text: "Which branch?" });
		const { messageCount } = await pi.send<{ messageCount: number }>({ type: "get_state" });
		assert.equal(messageCount, 0, "the report reached the model's context or started a turn");
		endAgent(reviewer);
	} finally {
		pi.close();
	}
});

/** The tools a real `pi` with this package gives its model, run with `env`. */
async function toolsOf(env: NodeJS.ProcessEnv, args: string[] = []): Promise<string[]> {
	const pi = startPi(env, ["-e", join(ROOT, "test", "fixtures", "tools-probe"), ...args]);
	try {
		const note = pi.next((record) => record.type === "extension_ui_request" && record.method === "notify");
		await pi.send({ type: "prompt", message: "/tools-probe" });
		return String((await note).message).split(",");
	} finally {
		pi.close();
	}
}

test("Main's model has no agent_report and no tool to start agents", async () => {
	const tools = await toolsOf({ ...core.env, HC_TERMINAL_ID: main });
	assert.ok(tools.includes("read"), `tools: ${tools}`);
	assert.deepEqual(
		tools.filter((tool) => /agent|report|herdr|hc_/i.test(tool)),
		[],
	);
});

test("a Pi started with the report marker has agent_report, also under the launcher's tools allowlist", async () => {
	const env = { ...core.env, HC_TERMINAL_ID: main, [REPORT_ENV]: "reviewer" };
	assert.ok((await toolsOf(env)).includes(REPORT_TOOL));

	const reviewer = findAgent("reviewer", [BUILT_IN_AGENTS])!;
	const { argv } = launchCommand(reviewer, undefined, ["pi"], {});
	const allowlist = argv.slice(argv.indexOf("--tools"), argv.indexOf("--tools") + 2);
	assert.deepEqual(await toolsOf(env, allowlist), [...reviewer.tools!, REPORT_TOOL].sort());
});
