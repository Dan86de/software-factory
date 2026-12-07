/**
 * From `hc events` to the note Main shows: pure functions, fed a stream recorded from a real hc core.
 *
 * In the recording Main is t1. Before it followed: t2 runs elsewhere, t3 is Main's agent `notes`
 * with a report already written, t4 is a child of Main that is not an agent. Then the agent
 * `reviewer` starts as t5, reports done, t2 and t4 write report documents too, the reviewer
 * reports stuck, and it is removed.
 *
 * A second recording, further down, has agents that stop without a report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	newReportWatch,
	newRunWatch,
	type Note,
	noteLine,
	onEvent,
	onReport,
	parseReport,
	type Read,
	REPORT_MESSAGE,
	type ReportWatch,
	reportMessage,
	type Unreported,
	unreportedNote,
} from "../extensions/agent/reports.ts";
import { ROOT } from "./pi-rpc.ts";

const [snapshot, created, reviewerDone, elsewhere, helper, reviewerStuck, finished, removed] = readFileSync(
	join(ROOT, "test", "fixtures", "report-events.jsonl"),
	"utf8",
)
	.trim()
	.split("\n")
	.map((line) => JSON.parse(line));

/** `onEvent`, for an event that only asks for report documents to be read. */
function readsOf(watch: ReportWatch, record: unknown): Read[] {
	const work = onEvent(watch, record);
	assert.ok(work.every((item) => "doc" in item), `a stop: ${JSON.stringify(work)}`);
	return work as Read[];
}

const DONE = { state: "done", text: "Two findings:\nextensions/a.ts:3 - unused import.\n  extensions/b.ts:9 - no test." };
const STUCK = { state: "stuck", text: "Which branch should I review?" };

/** Main after the snapshot and the reviewer's start, with the old report of `notes` read quietly. */
function following(): ReportWatch {
	const reports = newReportWatch();
	for (const read of readsOf(reports, snapshot)) onReport(reports, read, { value: { state: "done", text: "old" }, version: 1 });
	readsOf(reports, created);
	return reports;
}

test("a report document event of Main's agent becomes one note, `reviewer is done: ...`", () => {
	const reports = following();

	const reads = readsOf(reports, reviewerDone);
	assert.deepEqual(reads, [{ terminal: "t5", doc: "factory.report.t5", quiet: false }]);

	const note = onReport(reports, reads[0], { value: DONE, version: 1 });
	assert.deepEqual(note, { agent: "reviewer", terminal: "t5", state: "done", text: DONE.text });
	assert.equal(noteLine(note!), "reviewer is done: Two findings: extensions/a.ts:3 - unused import. extensions/b.ts:9 - no test.");
});

test("a stuck report says so", () => {
	const reports = following();
	onReport(reports, readsOf(reports, reviewerDone)[0], { value: DONE, version: 1 });

	const note = onReport(reports, readsOf(reports, reviewerStuck)[0], { value: STUCK, version: 2 });
	assert.equal(noteLine(note!), "reviewer is stuck: Which branch should I review?");
});

test("the snapshot reads Main's agents' reports quietly, so a report Main already had is not shown again", () => {
	const reports = newReportWatch();
	const reads = readsOf(reports, snapshot);
	assert.deepEqual(reads, [{ terminal: "t3", doc: "factory.report.t3", quiet: true }]);
	assert.equal(onReport(reports, reads[0], { value: { state: "done", text: "old" }, version: 1 }), undefined);
	assert.deepEqual([...reports.agents], [["t3", "notes"]], "t4 is Main's child but not an agent");
});

test("a snapshot after missed events shows a report that came in the gap, and only once", () => {
	const reports = following();
	const later = { ...snapshot, terminals: [...snapshot.terminals, created.params.data] };

	const reads = readsOf(reports, later);
	assert.ok(reads.every((read: Read) => !read.quiet));
	const t5 = reads.find((read: Read) => read.terminal === "t5")!;
	assert.equal(onReport(reports, t5, { value: DONE, version: 1 })?.agent, "reviewer");
	assert.equal(onReport(reports, t5, { value: DONE, version: 1 }), undefined, "the same version again is old news");
	const t3 = reads.find((read: Read) => read.terminal === "t3")!;
	assert.equal(onReport(reports, t3, { value: { state: "done", text: "old" }, version: 1 }), undefined, "notes' report was already seen");
});

test("a report written while the snapshot's quiet read was out is shown once, not passed over", () => {
	const reports = newReportWatch();
	const [quiet] = readsOf(reports, snapshot);
	assert.equal(quiet.quiet, true);
	// notes (t3) reports again after Main followed: its doc event announces version 2 before the quiet read returns it.
	const event = { ...reviewerDone, params: { ...reviewerDone.params, data: { name: "factory.report.t3", version: 2 } } };
	const [announced] = readsOf(reports, event);

	assert.equal(onReport(reports, quiet, { value: STUCK, version: 2 })?.state, "stuck", "the quiet read passed over a new report");
	assert.equal(onReport(reports, announced, { value: STUCK, version: 2 }), undefined, "the same report shown twice");
});

test("reports of terminals that are not Main's agents are not read", () => {
	const reports = following();
	assert.deepEqual(readsOf(reports, elsewhere), [], "t2 is not Main's child");
	assert.deepEqual(readsOf(reports, helper), [], "t4 is Main's child but not an agent");
});

test("an older version read after a newer one is not shown", () => {
	const reports = following();
	const first = readsOf(reports, reviewerDone)[0];
	const second = readsOf(reports, reviewerStuck)[0];
	assert.equal(onReport(reports, second, { value: STUCK, version: 2 })?.state, "stuck");
	assert.equal(onReport(reports, first, { value: DONE, version: 1 }), undefined);
});

test("a removed agent is forgotten, and its finish alone makes no note", () => {
	const reports = following();
	assert.deepEqual(readsOf(reports, finished), []);
	assert.deepEqual(readsOf(reports, removed), []);
	assert.equal(reports.agents.has("t5"), false);
	assert.deepEqual(readsOf(reports, reviewerDone), []);
});

test("only a document an agent_report wrote is a report", () => {
	assert.deepEqual(parseReport(DONE), DONE);
	assert.equal(parseReport(null), undefined, "a deleted document");
	assert.equal(parseReport({ state: "working", text: "x" }), undefined);
	assert.equal(parseReport({ state: "done" }), undefined);
	assert.equal(noteLine({ agent: "reviewer", terminal: "t5", state: "done", text: "  " }), "reviewer is done.");
	assert.match(reportMessage({ agent: "reviewer", terminal: "t5", state: "done", text: "  " }).content, /it is done:\n\n\(no text\)$/);
});

test("one report becomes one message for Main's next prompt, hidden, saying who reported", () => {
	const reports = following();
	const note = onReport(reports, readsOf(reports, reviewerDone)[0], { value: DONE, version: 1 })!;

	assert.deepEqual(reportMessage(note), {
		customType: REPORT_MESSAGE,
		content: `Report from reviewer, an agent the person started with /agent beside you (terminal t5); it is done:\n\n${DONE.text}`,
		display: false,
		details: note,
	});
});

test("several reports become one message each", () => {
	const reports = following();
	const reads = [reviewerDone, elsewhere, helper, reviewerStuck].flatMap((record) => readsOf(reports, record));
	const docs = [
		{ value: DONE, version: 1 },
		{ value: STUCK, version: 2 },
	];
	const messages = reads.map((read, i) => onReport(reports, read, docs[i])).flatMap((note) => (note ? [reportMessage(note).content] : []));

	assert.equal(messages.length, 2);
	assert.match(messages[0], /^Report from reviewer, .* it is done:\n\nTwo findings:/);
	assert.match(messages[1], /^Report from reviewer, .* it is stuck and needs the person:\n\nWhich branch should I review\?$/);
});

/**
 * A second recording, of agents that stop. Main is t1 and follows from the start. Each child is an
 * agent named for what it does: `blocker` (t2) works, then goes blocked on a permission dialog;
 * `failer` (t3) works, then errors; `quitter` (t4) works and exits with code 3; `reporter` (t5)
 * works, reports and exits; `killed` (t6) works and is killed, as `/agent stop` kills.
 */
const stopEvents = readFileSync(join(ROOT, "test", "fixtures", "stop-events.jsonl"), "utf8")
	.trim()
	.split("\n")
	.map((line) => JSON.parse(line));

const stopsOf = (watch: ReportWatch, records: unknown[]) => records.flatMap((record) => onEvent(watch, record)).filter((work): work is Unreported => !("doc" in work));

const status = (terminal: string, state: string | null) => ({ method: "event", params: { type: "status", terminal, data: { status: state && { app: "pi", state } } } });
const exited = (terminal: string) => ({ method: "event", params: { type: "finished", terminal, data: { reason: "exited", exit_code: 0 } } });

test("an agent that goes blocked, errors or exits without a report stops; one that reported or was killed does not", () => {
	const watch = newReportWatch();
	assert.deepEqual(stopsOf(watch, stopEvents), [
		{ terminal: "t2", agent: "blocker", why: "blocked (Allow bash: rm -rf build?)" },
		{ terminal: "t3", agent: "failer", why: "error (429 rate limited)" },
		{ terminal: "t4", agent: "quitter", why: "exited with code 3" },
	]);
});

test("a stopped agent's note says so, and its message hands Main's model its screen", () => {
	const [, , quitter] = stopsOf(newReportWatch(), stopEvents);
	const note = unreportedNote(quitter, { text: "Reading extensions/a.ts\n\n\n" });
	assert.deepEqual(note, { agent: "quitter", terminal: "t4", state: "stopped", text: "exited with code 3", screen: { text: "Reading extensions/a.ts" } });
	assert.equal(noteLine(note), "quitter stopped without a report: exited with code 3");

	const message = reportMessage(note);
	assert.equal(message.customType, REPORT_MESSAGE);
	assert.equal(message.display, false);
	assert.equal(
		message.content,
		"No report from quitter, an agent the person started with /agent beside you (terminal t4): it stopped without a report: exited with code 3. Its screen:\n\nReading extensions/a.ts",
	);
});

test("a stopped agent whose screen could not be read still makes its note and message", () => {
	const [blocker] = stopsOf(newReportWatch(), stopEvents);
	const note: Note = unreportedNote(blocker, { error: "hc terminal.read: not_found" });
	assert.equal(noteLine(note), "blocker stopped without a report: blocked (Allow bash: rm -rf build?)");
	assert.match(reportMessage(note).content, /Its screen:\n\n\(its screen could not be read: hc terminal\.read: not_found\)$/);
});

test("an agent stops once per piece of work: working again after it stopped, it owes a report again", () => {
	const watch = newReportWatch();
	const created = stopEvents.slice(0, 2);
	assert.equal(stopsOf(watch, [...created, status("t2", "blocked"), status("t2", "error")]).length, 1, "blocked, then error, without working between");
	assert.deepEqual(
		stopsOf(watch, [status("t2", "working"), exited("t2")]).map((stop) => stop.why),
		["exited"],
	);
});

test("an agent that reported owes nothing until it works again", () => {
	const watch = newReportWatch();
	const report = { method: "event", params: { type: "doc", data: { name: "factory.report.t2", version: 1 } } };
	assert.deepEqual(stopsOf(watch, [...stopEvents.slice(0, 2), status("t2", "working"), report, status("t2", "blocked")]), []);
	assert.equal(stopsOf(watch, [status("t2", "working"), status("t2", "blocked")]).length, 1);
});

test("at the start, an agent already stopped is not news, and one at work owes a report", () => {
	const watch = newReportWatch();
	const agent = (address: string, name: string, state: string) => ({ address, labels: { "factory.agent": name }, state: "live", status: { app: "pi", state } });
	assert.deepEqual(stopsOf(watch, [{ terminals: [agent("t2", "blocker", "blocked"), agent("t3", "worker", "working")] }]), []);
	assert.deepEqual(
		stopsOf(watch, [exited("t2"), exited("t3")]).map((stop) => stop.agent),
		["worker"],
	);
});

test("a snapshot after missed events stops an agent that went blocked in the gap", () => {
	const watch = newReportWatch();
	stopsOf(watch, stopEvents.slice(0, 2));
	const later = { terminals: [{ ...stopEvents[1].params.data, status: { app: "pi", state: "blocked" } }] };
	assert.deepEqual(stopsOf(watch, [later]), [{ terminal: "t2", agent: "blocker", why: "blocked" }]);
});

/**
 * `agent_run` waits for one agent, `ChangeReviewer` in t7, a child of the implementer t6, which
 * started it with a task and the label `factory.run`.
 */
const RUN_AGENT = { address: "t7", name: "changereviewer", parent: "t6", labels: { "factory.agent": "changereviewer", "factory.run": "agent_run" }, state: "live" };
const runSnapshot = (status: string | null = null) => ({ terminals: [{ ...RUN_AGENT, status: status && { app: "pi", state: status } }] });
const doc = (terminal: string, version: number) => ({ method: "event", params: { type: "doc", data: { name: `factory.report.${terminal}`, version } } });
const ended = (terminal: string, reason: string) => ({ method: "event", params: { type: "finished", terminal, data: { reason } } });
const removedEvent = (terminal: string) => ({ method: "event", params: { type: "removed", terminal, data: {} } });

test("the Pi that started an agent with agent_run follows no report of it: the tool waits for it", () => {
	const watch = newReportWatch();
	assert.deepEqual(onEvent(watch, { method: "event", params: { type: "created", terminal: "t7", data: RUN_AGENT } }), []);
	assert.deepEqual(onEvent(watch, doc("t7", 1)), []);
	assert.deepEqual(onEvent(watch, status("t7", "blocked")), []);
	assert.deepEqual(onEvent(watch, { terminals: [RUN_AGENT] }), []);
});

test("agent_run's wait reads a report written before it followed: it is the answer, not old news", () => {
	const watch = newRunWatch("t7", "changereviewer");
	const reads = readsOf(watch, runSnapshot("working"));
	assert.deepEqual(reads, [{ terminal: "t7", doc: "factory.report.t7", quiet: false }]);
	assert.deepEqual(onReport(watch, reads[0], { value: DONE, version: 1 }), { agent: "changereviewer", terminal: "t7", ...DONE });
});

test("agent_run's wait reads each report document event of its agent, and only of its agent", () => {
	const watch = newRunWatch("t7", "changereviewer");
	readsOf(watch, runSnapshot());
	assert.deepEqual(readsOf(watch, doc("t9", 1)), []);
	assert.deepEqual(readsOf(watch, doc("t7", 1)), [{ terminal: "t7", doc: "factory.report.t7", quiet: false }]);
});

test("agent_run's agent that ends its turn without a report stops, but not when Pi says idle before its first turn", () => {
	const watch = newRunWatch("t7", "changereviewer");
	assert.deepEqual(stopsOf(watch, [runSnapshot("idle"), status("t7", "idle")]), []);
	assert.deepEqual(stopsOf(watch, [status("t7", "working"), status("t7", "done")]), [
		{ terminal: "t7", agent: "changereviewer", why: "ended its turn without a report (done)" },
	]);

	const cancelled = newRunWatch("t7", "changereviewer");
	assert.deepEqual(
		stopsOf(cancelled, [runSnapshot("working"), status("t7", "idle")]).map((stop) => stop.why),
		["ended its turn without a report (idle)"],
	);
});

test("agent_run's agent whose first turn ended before the wait followed stops, as hc counted the turn", () => {
	const watch = newRunWatch("t7", "changereviewer");
	const finishedTurn = { terminals: [{ ...RUN_AGENT, status: { app: "pi", state: "idle" }, turn: 1 }] };
	assert.deepEqual(
		stopsOf(watch, [finishedTurn]).map((stop) => stop.why),
		["ended its turn without a report (idle)"],
	);
	// Main's own watch counts no turns: its agents wait for the person between them.
	assert.deepEqual(stopsOf(newReportWatch(), [{ terminals: [{ ...finishedTurn.terminals[0], labels: { "factory.agent": "notes" } }] }]), []);
});

test("agent_run's agent that reported and then ends its turn does not stop: the report is the answer", () => {
	const watch = newRunWatch("t7", "changereviewer");
	assert.deepEqual(stopsOf(watch, [runSnapshot("working"), doc("t7", 1), status("t7", "done")]), []);
});

test("agent_run's agent that is killed or removed before it reported stops, so the wait ends", () => {
	const killed = newRunWatch("t7", "changereviewer");
	assert.deepEqual(
		stopsOf(killed, [runSnapshot("working"), ended("t7", "killed")]).map((stop) => stop.why),
		["was ended before it reported"],
	);

	const removed = newRunWatch("t7", "changereviewer");
	assert.deepEqual(
		stopsOf(removed, [runSnapshot("working"), removedEvent("t7")]).map((stop) => stop.why),
		["was removed before it reported"],
	);

	const gone = newRunWatch("t7", "changereviewer");
	assert.deepEqual(stopsOf(gone, [{ terminals: [] }]), [{ terminal: "t7", agent: "changereviewer", why: "was removed before it reported" }]);
});
