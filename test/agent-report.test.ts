/**
 * Reports in a private headless hc core: a report document reaches Main through `hc events`, and
 * the real `pi` with this package, running as Main in that core, keeps it as a note. Which Pis have
 * `agent_report` is read from the real `pi` too.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { followReports, waitForReport } from "../extensions/agent/follow.ts";
import { BUILT_IN_AGENTS, findAgent } from "../extensions/agent/agents.ts";
import { agentLabels, launchCommand, REPORT_ENV, REPORT_TOOL, RUN_TOOL, runLabels } from "../extensions/agent/launch.ts";
import { type Note, reportDoc } from "../extensions/agent/reports.ts";
import { readDoc, readScreen, writeDoc } from "../extensions/herdr/api.ts";
import { childRunArgs } from "../extensions/herdr/child.ts";
import { type HcCore, startCore } from "./hc-core.ts";
import { PROBE_NOTE } from "./fixtures/model-probe/index.ts";
import { ROOT, startPi } from "./pi-rpc.ts";

const WAIT_MS = 10_000;

let core: HcCore;
let main: string;

before(() => {
	core = startCore();
	main = core.hc(["run", "--bg", "--name", "main", "--", "sleep", "600"]).address;
});

after(() => core?.stop());

/** A child of Main started as /agent starts one, running `sleep`, or `argv`, in place of Pi. */
function startAgent(name: string, argv = ["sleep", "600"]): string {
	return core.hc(childRunArgs({ name, cwd: "/", argv, env: {}, labels: agentLabels(name) }, main)).address;
}

/** A child of Main started as agent_run starts one, running `argv` in place of Pi. */
function startRunAgent(name: string, argv = ["sleep", "600"]): string {
	return core.hc(childRunArgs({ name, cwd: "/", argv, env: {}, labels: runLabels(name) }, main)).address;
}

/** A shell command that reports a program status as Pi does (OSC 7501), `message` base64 as Pi sends it. */
const programStatus = (state: string, message?: string) =>
	`printf '\\033]7501;state=${state}:app=pi${message ? `:msg=${Buffer.from(message).toString("base64")}` : ""}\\033\\\\'`;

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
	const following = followReports(main, (note) => notes.push(note), { onTrouble: (why) => troubles.push(why), env: core.env });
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

test("reports of several agents reach Main in the order they were written", async () => {
	const notes: Note[] = [];
	const agents = ["warm", "a", "b", "slow"].map((name) => startAgent(name));
	// The first report written, slow's, is the slowest to read, as a busy core can make it: the notes still come out in order.
	const read = async (doc: string) => {
		if (doc === reportDoc(agents[3])) await new Promise((resolve) => setTimeout(resolve, 500));
		return readDoc(doc, core.env);
	};
	const following = followReports(main, (note) => notes.push(note), { env: core.env, read });
	try {
		// Once Main hears one agent, the others' reports are written back to back, out of the order they started in.
		await reportUntil(agents[0], { state: "done", text: "warm-up" }, () => notes[0]);
		notes.length = 0;
		await writeDoc(reportDoc(agents[3]), { state: "done", text: "1" }, core.env);
		await writeDoc(reportDoc(agents[1]), { state: "stuck", text: "2" }, core.env);
		await writeDoc(reportDoc(agents[2]), { state: "done", text: "3" }, core.env);

		for (const deadline = Date.now() + WAIT_MS; notes.length < 3 && Date.now() < deadline; ) await new Promise((resolve) => setTimeout(resolve, 100));
		assert.deepEqual(
			notes.map((note) => `${note.agent} ${note.text}`),
			["slow 1", "a 2", "b 3"],
		);
		agents.forEach(endAgent);
	} finally {
		following.stop();
	}
});

test("an agent that goes blocked or exits without a report reaches Main as a note with its screen; one killed makes none", async () => {
	const notes: Note[] = [];
	const lost: string[] = [];
	// A screen that cannot be read, as when the terminal is gone by then, still leaves the note.
	const screen = (terminal: string) => (lost.includes(terminal) ? Promise.reject(new Error("not_found")) : readScreen(terminal, core.env));
	const following = followReports(main, (note) => notes.push(note), { env: core.env, screen });
	const waitFor = async (count: number) => {
		for (const deadline = Date.now() + WAIT_MS; notes.length < count && Date.now() < deadline; ) await new Promise((resolve) => setTimeout(resolve, 100));
	};
	try {
		// Main hears its agents once a report gets through; only then do the others start.
		const warm = startAgent("warm");
		await reportUntil(warm, { state: "done", text: "warm-up" }, () => notes[0]);
		notes.length = 0;
		const blocker = startAgent("blocker", ["sh", "-c", `${programStatus("working")}; echo 'Allow bash: rm -rf build?'; sleep 0.5; ${programStatus("blocked", "Allow bash?")}; sleep 600`]);
		const quitter = startAgent("quitter", ["sh", "-c", `${programStatus("working")}; echo 'Reading extensions/a.ts'; sleep 1; exit 2`]);
		const vanished = startAgent("vanished", ["sh", "-c", `${programStatus("working")}; sleep 1; exit 1`]);
		lost.push(vanished);

		await waitFor(3);
		assert.deepEqual(
			[...notes].sort((a, b) => a.agent.localeCompare(b.agent)),
			[
				{ agent: "blocker", terminal: blocker, state: "stopped", text: "blocked (Allow bash?)", screen: { text: "Allow bash: rm -rf build?" } },
				{ agent: "quitter", terminal: quitter, state: "stopped", text: "exited with code 2", screen: { text: "Reading extensions/a.ts" } },
				{ agent: "vanished", terminal: vanished, state: "stopped", text: "exited with code 1", screen: { error: "not_found" } },
			],
		);

		// Killed at work, as /agent stop kills it; the agent that exits after it shows its note came through.
		const busy = startAgent("busy", ["sh", "-c", `${programStatus("working")}; sleep 600`]);
		endAgent(busy);
		const after = startAgent("after", ["sh", "-c", `${programStatus("working")}; exit 4`]);
		await waitFor(4);
		assert.deepEqual(
			notes.slice(3).map((note) => note.agent),
			["after"],
			"killing an agent made a note",
		);
		[warm, blocker, quitter, vanished, after].forEach(endAgent);
	} finally {
		following.stop();
	}
});

test("an agent that stopped without a report reaches Main's model with the next prompt, with its screen", async () => {
	const pi = startPi({ ...core.env, HC_TERMINAL_ID: main }, ["-e", join(ROOT, "test", "fixtures", "model-probe"), "--model", "probe/probe"]);
	const entries = async () => (await pi.send<{ entries: any[] }>({ type: "get_entries" })).entries.filter((e) => e.type === "custom" && e.customType === "agent-report");
	try {
		await pi.send({ type: "set_auto_retry", enabled: false });
		const warm = startAgent("warm");
		await reportUntil(warm, { state: "done", text: "warm-up" }, async () => ((await entries()).length ? true : undefined));
		const quitter = startAgent("quitter", ["sh", "-c", `${programStatus("working")}; echo 'Half way through extensions/a.ts'; sleep 1; exit 2`]);
		let stop: any;
		for (const deadline = Date.now() + WAIT_MS; !stop && Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 100)))
			stop = (await entries()).find((e) => e.data.state === "stopped");
		assert.ok(stop, "no note for the agent that stopped");
		assert.equal(stop.data.text, "exited with code 2");

		const note = pi.next((record) => record.type === "extension_ui_request" && String(record.message).startsWith(PROBE_NOTE));
		const ended = pi.next((record) => record.type === "agent_end");
		await pi.send({ type: "prompt", message: "What happened?" });
		const messages = JSON.parse(String((await note).message).slice(PROBE_NOTE.length)) as { role: string; text: string }[];
		await ended;
		assert.equal(
			messages.at(-1)?.text,
			`No report from quitter, an agent the person started with /agent beside you (terminal ${quitter}): it stopped without a report: exited with code 2. Its screen:\n\nHalf way through extensions/a.ts`,
		);
		endAgent(warm);
		core.hc(["rm", quitter]);
	} finally {
		pi.close();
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
		assert.equal(messageCount, 0, "the report started a turn");
		endAgent(reviewer);
	} finally {
		pi.close();
	}
});

test("a report starts no turn, and the next prompt hands every report since the last one to the model, oldest first", async () => {
	const pi = startPi({ ...core.env, HC_TERMINAL_ID: main }, ["-e", join(ROOT, "test", "fixtures", "model-probe"), "--model", "probe/probe"]);
	const sent = async (prompt: string) => {
		const note = pi.next((record) => record.type === "extension_ui_request" && String(record.message).startsWith(PROBE_NOTE));
		const ended = pi.next((record) => record.type === "agent_end");
		await pi.send({ type: "prompt", message: prompt });
		const messages = JSON.parse(String((await note).message).slice(PROBE_NOTE.length)) as { role: string; text: string }[];
		await ended;
		return messages;
	};
	const notes = async () => {
		const { entries } = await pi.send<{ entries: any[] }>({ type: "get_entries" });
		return entries.filter((e) => e.type === "custom" && e.customType === "agent-report").map((e) => e.data.text);
	};
	try {
		await pi.send({ type: "set_auto_retry", enabled: false });
		const [reviewer, notesAgent] = [startAgent("reviewer"), startAgent("notes")];
		await reportUntil(reviewer, { state: "done", text: "first report" }, async () => ((await notes()).length ? true : undefined));
		await writeDoc(reportDoc(notesAgent), { state: "stuck", text: "second report" }, core.env);
		await reportUntil(reviewer, { state: "done", text: "third report" }, async () => ((await notes()).includes("third report") ? true : undefined));
		const shown = await notes();

		const state = await pi.send<{ messageCount: number; isStreaming: boolean }>({ type: "get_state" });
		assert.deepEqual([state.messageCount, state.isStreaming], [0, false], "a report started a turn");

		const first = await sent("What did the agents say?");
		assert.deepEqual(first[0], { role: "user", text: "What did the agents say?" });
		const reports = first.slice(1);
		assert.ok(reports.every((message) => message.role === "custom"));
		assert.deepEqual(
			reports.map((message) => message.text.split("\n\n")[1]),
			shown,
			"the model got other reports, or in another order, than the notes Main showed",
		);
		assert.match(reports[0].text, /^Report from reviewer, an agent the person started with \/agent beside you \(terminal t\w+\); it is done:/);
		assert.ok(shown.includes("second report"), `notes: ${shown}`);
		assert.ok(shown.indexOf("second report") < shown.indexOf("third report"));

		const second = await sent("And now?");
		assert.deepEqual(second.at(-1), { role: "user", text: "And now?" }, "a report was handed over twice");
		endAgent(reviewer);
		endAgent(notesAgent);
	} finally {
		pi.close();
	}
});

test("agent_run's wait gets its agent's report, also one written before it followed, and Main shows no note of it", async () => {
	const notes: Note[] = [];
	const following = followReports(main, (note) => notes.push(note), { env: core.env });
	try {
		const early = startRunAgent("early");
		await writeDoc(reportDoc(early), { state: "done", text: "Written before the wait." }, core.env);
		assert.deepEqual(await waitForReport(early, "early", { env: core.env }), { agent: "early", terminal: early, state: "done", text: "Written before the wait." });

		const late = startRunAgent("late");
		const waiting = waitForReport(late, "late", { env: core.env });
		await new Promise((resolve) => setTimeout(resolve, 500));
		await writeDoc(reportDoc(late), { state: "stuck", text: "Which spec?" }, core.env);
		assert.deepEqual(await waiting, { agent: "late", terminal: late, state: "stuck", text: "Which spec?" });

		// Main hears a report of its own agent written after them: the ones before it made no note.
		const own = startAgent("own");
		await reportUntil(own, { state: "done", text: "mine" }, () => notes.find((note) => note.agent === "own"));
		assert.deepEqual(
			notes.map((note) => note.agent),
			notes.map(() => "own"),
		);
		[early, late, own].forEach(endAgent);
	} finally {
		following.stop();
	}
});

test("agent_run's wait ends with the screen when its agent ends its turn without a report, or is ended", async () => {
	const quiet = startRunAgent("quiet", ["sh", "-c", `${programStatus("idle")}; sleep 0.5; ${programStatus("working")}; echo 'All looks fine.'; sleep 0.5; ${programStatus("done")}; sleep 600`]);
	assert.deepEqual(await waitForReport(quiet, "quiet", { env: core.env }), {
		agent: "quiet",
		terminal: quiet,
		state: "stopped",
		text: "ended its turn without a report (done)",
		screen: { text: "All looks fine." },
	});

	// Its whole turn ends before the wait follows.
	const quick = startRunAgent("quick", ["sh", "-c", `${programStatus("working")}; echo 'Quick answer.'; ${programStatus("done")}; sleep 600`]);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(core.hc(["get", quick]).turn, 1);
	assert.deepEqual(await waitForReport(quick, "quick", { env: core.env }), {
		agent: "quick",
		terminal: quick,
		state: "stopped",
		text: "ended its turn without a report (done)",
		screen: { text: "Quick answer." },
	});
	endAgent(quick);

	const busy = startRunAgent("busy", ["sh", "-c", `${programStatus("working")}; sleep 600`]);
	const waiting = waitForReport(busy, "busy", { env: core.env, screen: () => Promise.reject(new Error("not_found")) });
	await new Promise((resolve) => setTimeout(resolve, 500));
	endAgent(busy);
	const note = await waiting;
	assert.equal(note.state, "stopped");
	assert.match(note.text, /^was (ended|removed) before it reported$/);
	endAgent(quiet);
});

test("agent_run's wait ends when it is cancelled", async () => {
	const slow = startRunAgent("slow");
	const controller = new AbortController();
	const waiting = waitForReport(slow, "slow", { env: core.env, signal: controller.signal });
	controller.abort();
	await assert.rejects(waiting, /cancelled/);
	endAgent(slow);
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

test("an agent whose tools name agent_run has it; Main and other agents do not", async () => {
	const env = { ...core.env, HC_TERMINAL_ID: main, [REPORT_ENV]: "implementer" };
	const implementer = findAgent("implementer", [BUILT_IN_AGENTS])!;
	const { argv } = launchCommand(implementer, undefined, ["pi"], {});
	const allowlist = argv.slice(argv.indexOf("--tools"), argv.indexOf("--tools") + 2);
	assert.ok((await toolsOf(env, allowlist)).includes(RUN_TOOL));
	assert.equal((await toolsOf({ ...core.env, HC_TERMINAL_ID: main })).includes(RUN_TOOL), false);
});
